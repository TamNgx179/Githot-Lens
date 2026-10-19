import { HttpException, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { AiGateway } from '../ai/ai-gateway.service.js';
import { AiProviderError } from '../ai/ai-provider.error.js';
import type { AiFinishReason, AiRequest } from '../ai/ai.types.js';
import { validateToolCall } from '../ai/tool-calls.js';
import type { Principal } from '../auth/security/session.service.js';
import { RagError } from '../rag/rag-index.js';
import type { RagRetrieval } from '../rag/rag.types.js';
import { ChatAdmission, type AttemptOutcome } from './chat-admission.js';
import { CHAT_CONFIG, type ChatConfig } from './chat.config.js';
import { CHAT_LIMITS, type ChatEnvelope, type ChatSourceRef } from './chat.contract.js';
import { CHAT_RAG_RETRIEVER, CHAT_TOOLS, type ChatRagRetriever, type ChatToolRegistry } from './chat.ports.js';
import { buildChatMessages, buildRagMessages, CHAT_INSTRUCTIONS, extractCitations, RAG_INSTRUCTIONS } from './chat-prompt.js';
import type { ChatStreamDto } from './dto/chat-stream.dto.js';

/** Distributes the Omit across the envelope union so each variant keeps its own fields. */
type EnvelopeBody = ChatEnvelope extends infer E ? (E extends ChatEnvelope ? Omit<E, 'v' | 'requestId' | 'seq'> : never) : never;

export class ChatFailure extends Error {
  constructor(readonly code: string, readonly retryable = false) {
    super(code);
    this.name = 'ChatFailure';
  }
}

/** Opened stream. `dispose()` must be called if `events()` is never consumed, so admission is released. */
export interface ChatStreamSession {
  events(): AsyncGenerator<ChatEnvelope>;
  dispose(): void;
}

function httpError(status: HttpStatus, code: string, extra: Record<string, unknown> = {}) {
  return new HttpException({ code, ...extra }, status);
}

/**
 * Chat orchestration: eligibility, admission, optional RAG context, provider stream and
 * envelope normalisation. Stateless towards content: prompts and answers are never stored or
 * logged on the server (architecture: "Chat thường không lưu server").
 */
@Injectable()
export class ChatService {
  capabilities() {
    const info = this.ai.providerInfo;
    return { provider: info.id, model: info.model, privateEligible: this.config.privateDataProviders.includes(info.id),
      blocked: info.blocked, hardOutputTokenCap: info.id !== 'codex',
      // Codex's endpoint does not enforce the requested cap; do not advertise a hard budget.
      available: info.configured && info.id !== 'codex' && !info.blocked };
  }
  constructor(
    private readonly ai: AiGateway,
    private readonly admission: ChatAdmission,
    @Inject(CHAT_CONFIG) private readonly config: ChatConfig,
    @Optional() @Inject(CHAT_TOOLS) private readonly tools: ChatToolRegistry = [],
    @Optional() @Inject(CHAT_RAG_RETRIEVER) private readonly retriever?: ChatRagRetriever,
  ) {}

  /** All refusals happen here, before any SSE header is written, so they surface as HTTP errors. */
  async open(principal: Principal, dto: ChatStreamDto, signal: AbortSignal): Promise<ChatStreamSession> {
    const prompt = dto.prompt;
    if (!prompt.trim() || prompt.includes('\0')) throw httpError(HttpStatus.BAD_REQUEST, 'INVALID_PROMPT');
    if (prompt.length > CHAT_LIMITS.promptChars) throw httpError(HttpStatus.PAYLOAD_TOO_LARGE, 'PROMPT_TOO_LONG');
    const provider = this.ai.providerInfo;
    if (provider.configured === false) throw httpError(HttpStatus.SERVICE_UNAVAILABLE, 'PROVIDER_NOT_CONFIGURED');
    if (provider.id === 'codex') throw httpError(HttpStatus.SERVICE_UNAVAILABLE, 'PROVIDER_CAPABILITY_UNAVAILABLE');
    if (dto.consent.dataClass === 'private' && !this.config.privateDataProviders.includes(provider.id)) {
      throw httpError(HttpStatus.FORBIDDEN, 'PROVIDER_NOT_ELIGIBLE');
    }
    if (provider.blocked) {
      throw httpError(HttpStatus.TOO_MANY_REQUESTS, provider.reason === 'QUOTA_EXHAUSTED' ? 'PROVIDER_QUOTA_EXHAUSTED' : 'PROVIDER_COOLDOWN',
        provider.retryAt ? { retryAfterMs: Math.max(0, provider.retryAt.getTime() - Date.now()) } : {});
    }
    const release = this.admission.admit(principal.userId, dto.requestId);
    let retrieval: RagRetrieval | undefined;
    try {
      if (dto.rag) retrieval = await this.retrieve(principal.userId, dto, signal);
      if (signal.aborted) throw httpError(HttpStatus.BAD_REQUEST, 'CANCELLED');
    } catch (error) {
      release('failed_before_data');
      throw error;
    }
    let started = false;
    return {
      events: () => {
        if (started) throw new Error('CHAT_STREAM_ALREADY_CONSUMED');
        started = true;
        return this.run(principal.userId, dto, retrieval, release, signal);
      },
      dispose: () => { if (!started) release('failed_before_data'); },
    };
  }

  private async retrieve(ownerId: string, dto: ChatStreamDto, signal: AbortSignal): Promise<RagRetrieval> {
    if (!this.retriever) throw httpError(HttpStatus.SERVICE_UNAVAILABLE, 'RAG_UNAVAILABLE');
    try {
      return await this.retriever.retrieve({ ownerId, documentId: dto.rag!.documentId, version: dto.rag!.version, question: dto.prompt }, signal);
    } catch (error) {
      if (!(error instanceof RagError)) throw httpError(HttpStatus.SERVICE_UNAVAILABLE, 'RAG_UNAVAILABLE');
      // Cross-owner, deleted and stale versions all look like "not found" (E-35).
      if (error.code === 'NOT_FOUND') throw httpError(HttpStatus.NOT_FOUND, 'RAG_INDEX_NOT_FOUND');
      if (error.code === 'EXPIRED') throw httpError(HttpStatus.GONE, 'RAG_INDEX_EXPIRED');
      if (error.code === 'MODEL_MISMATCH') throw httpError(HttpStatus.CONFLICT, 'RAG_INDEX_STALE');
      throw httpError(HttpStatus.BAD_REQUEST, 'RAG_INVALID_QUESTION');
    }
  }

  private async *run(
    ownerId: string,
    dto: ChatStreamDto,
    retrieval: RagRetrieval | undefined,
    release: (outcome: AttemptOutcome) => void,
    signal: AbortSignal,
  ): AsyncGenerator<ChatEnvelope> {
    let seq = 0;
    const frame = (body: EnvelopeBody): ChatEnvelope => ({ v: 1, requestId: dto.requestId, seq: seq++, ...body }) as ChatEnvelope;
    let partial = false;
    let outcome: AttemptOutcome | undefined;
    try {
      const info = this.ai.providerInfo;
      yield frame({ type: 'accepted', provider: info.id, model: info.model });
      const sources: ChatSourceRef[] = retrieval?.status === 'ok' ? retrieval.contexts.map((c) => ({ chunkId: c.chunkId, page: c.page })) : [];
      if (dto.rag && retrieval) {
        yield frame({ type: 'sources', status: retrieval.status, documentId: dto.rag.documentId, version: dto.rag.version, sources });
        if (retrieval.status === 'insufficient_sources') {
          // BR-26: report missing data; switching to plain chat is the user's explicit choice.
          yield frame({ type: 'complete', finishReason: 'insufficient_sources', citations: [], invalidCitations: 0 });
          outcome = 'completed';
          return;
        }
      }
      // Documents must never be able to trigger tools (BR-26), so RAG answers get no tools.
      const tools = dto.rag ? [] : [...this.tools];
      const request: AiRequest = {
        ownerId,
        requestId: dto.requestId,
        instructions: dto.rag ? RAG_INSTRUCTIONS : CHAT_INSTRUCTIONS,
        messages: dto.rag && retrieval?.status === 'ok' ? buildRagMessages(dto.prompt, retrieval.contexts) : buildChatMessages(dto.prompt),
        ...(tools.length ? { tools } : {}),
      };
      let answer = '';
      let finishReason: AiFinishReason | undefined;
      const toolCalls: { callId: string; name: string; arguments: Record<string, unknown> }[] = [];
      for await (const event of this.ai.stream(request, signal)) {
        if (event.type === 'delta') {
          if (!event.text) continue;
          answer += event.text;
          if (answer.length > CHAT_LIMITS.answerChars) throw new ChatFailure('ANSWER_TOO_LONG');
          partial = true;
          yield frame({ type: 'delta', text: event.text });
        } else if (event.type === 'tool_call') {
          if (toolCalls.length >= CHAT_LIMITS.maxToolCalls) throw new ChatFailure('TOO_MANY_TOOL_CALLS');
          // Adapters validate too; re-checking keeps the allowlist authoritative at the chat boundary.
          const args = validateToolCall(info.id, tools, event.name, event.arguments);
          toolCalls.push({ callId: event.callId, name: event.name, arguments: args });
        } else {
          finishReason = event.finishReason;
        }
      }
      if (!finishReason) throw new ChatFailure('STREAM_INTERRUPTED', !partial);
      for (const call of toolCalls) yield frame({ type: 'tool_call', ...call });
      const { citations, invalid } = dto.rag ? extractCitations(answer, sources) : { citations: [], invalid: 0 };
      yield frame({ type: 'complete', finishReason, citations, invalidCitations: invalid });
      outcome = 'completed';
    } catch (error) {
      outcome = partial ? 'failed_after_data' : 'failed_before_data';
      if (signal.aborted) return;
      yield frame({ type: 'error', ...describeError(error, partial) });
    } finally {
      release(outcome ?? (partial ? 'failed_after_data' : 'failed_before_data'));
    }
  }
}

/** Provider-neutral, content-free error for the client; never raw provider text. */
export function describeError(error: unknown, partial: boolean): { code: string; retryable: boolean; partial: boolean; retryAfterMs?: number } {
  if (error instanceof AiProviderError) {
    const isPartial = partial || error.partial;
    return {
      code: error.code, retryable: error.retryable && !isPartial, partial: isPartial,
      ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
    };
  }
  if (error instanceof ChatFailure) return { code: error.code, retryable: error.retryable && !partial, partial };
  return { code: 'CHAT_FAILED', retryable: false, partial };
}
