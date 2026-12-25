import { HttpException, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AiGateway } from '../ai/ai-gateway.service.js';
import { AiProviderError } from '../ai/ai-provider.error.js';
import type { AiFinishReason, AiRequest } from '../ai/ai.types.js';
import { validateToolCall } from '../ai/tool-calls.js';
import type { Principal } from '../auth/security/session.service.js';
import { RagError } from '../rag/rag-index.js';
import type { RagRetrieval } from '../rag/rag.types.js';
import { ChatAdmission, type AttemptOutcome, type AttemptRelease } from './chat-admission.js';
import { CHAT_CONFIG, type ChatConfig } from './chat.config.js';
import { CHAT_LIMITS, type ChatEnvelope, type ChatSourceRef } from './chat.contract.js';
import { CHAT_RAG_RETRIEVER, CHAT_TOOLS, type ChatRagRetriever, type ChatToolRegistry } from './chat.ports.js';
import { buildChatMessages, buildRagMessages, CHAT_INSTRUCTIONS, extractCitations, noSourceState, RAG_INSTRUCTIONS } from './chat-prompt.js';
import { CALENDAR_DRAFT_TOOL, CALENDAR_INSTRUCTIONS, groundCalendarDraft, toolDateContext } from './chat-tools.js';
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

function validateHistory(history: ChatStreamDto['history'] = []) {
  if (!Array.isArray(history) || history.length % 2 || history.length > CHAT_LIMITS.historyMessages) {
    throw httpError(HttpStatus.BAD_REQUEST, 'INVALID_HISTORY');
  }
  let chars = 0, bytes = 0;
  for (const [i, message] of history.entries()) {
    if (message?.role !== (i % 2 ? 'assistant' : 'user') || typeof message.text !== 'string' ||
      !message.text.trim() || message.text.includes('\0')) throw httpError(HttpStatus.BAD_REQUEST, 'INVALID_HISTORY');
    chars += message.text.length;
    bytes += Buffer.byteLength(message.text, 'utf8');
  }
  if (chars > CHAT_LIMITS.historyChars || bytes > CHAT_LIMITS.historyBytes) throw httpError(HttpStatus.BAD_REQUEST, 'INVALID_HISTORY');
}

/**
 * Chat orchestration: eligibility, admission, optional RAG context, provider stream and
 * envelope normalisation. Stateless towards content: prompts and answers are never stored or
 * logged on the server (architecture: "Chat thường không lưu server").
 */
@Injectable()
export class ChatService {
  constructor(
    private readonly ai: AiGateway,
    private readonly admission: ChatAdmission,
    @Inject(CHAT_CONFIG) private readonly config: ChatConfig,
    @Optional() @Inject(CHAT_TOOLS) private readonly tools: ChatToolRegistry = [],
    @Optional() @Inject(CHAT_RAG_RETRIEVER) private readonly retriever?: ChatRagRetriever,
  ) {}

  /** All refusals happen here, before any SSE header is written, so they surface as HTTP errors. */
  async open(principal: Principal, dto: ChatStreamDto, signal: AbortSignal): Promise<ChatStreamSession> {
    validateHistory(dto.history);
    // Capture the validated payload before the first await, including deferred SSE consumption.
    dto = { ...dto, consent: { ...dto.consent }, rag: dto.rag && { ...dto.rag },
      history: dto.history?.map(({ role, text }) => ({ role, text })) };
    const prompt = dto.prompt;
    if (!prompt.trim() || prompt.includes('\0')) throw httpError(HttpStatus.BAD_REQUEST, 'INVALID_PROMPT');
    if (prompt.length > CHAT_LIMITS.promptChars) throw httpError(HttpStatus.PAYLOAD_TOO_LARGE, 'PROMPT_TOO_LONG');
    const provider = this.ai.providerInfo;
    if (dto.consent.providerId !== undefined && dto.consent.providerId !== provider.id) {
      throw httpError(HttpStatus.FORBIDDEN, 'PROVIDER_NOT_ELIGIBLE');
    }
    if (dto.consent.dataClass === 'private' && !this.config.privateDataProviders.includes(provider.id)) {
      throw httpError(HttpStatus.FORBIDDEN, 'PROVIDER_NOT_ELIGIBLE');
    }
    if (provider.blocked) {
      throw httpError(HttpStatus.TOO_MANY_REQUESTS, provider.reason === 'QUOTA_EXHAUSTED' ? 'PROVIDER_QUOTA_EXHAUSTED' : 'PROVIDER_COOLDOWN',
        provider.retryAt ? { retryAfterMs: Math.max(0, provider.retryAt.getTime() - Date.now()) } : {});
    }
    // Bind retries to the same session, provider and consented input without retaining chat text.
    const fingerprint = createHash('sha256').update(JSON.stringify([
      principal.sessionId, provider.id, provider.model, dto.conversationId, prompt, dto.history ?? [],
      dto.rag?.documentId, dto.rag?.version, dto.consent.id, dto.consent.disclosureVersion, dto.consent.dataClass, dto.consent.providerId,
    ])).digest('hex');
    const release = this.admission.admit(principal.userId, dto.requestId, fingerprint);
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
    release: AttemptRelease,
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
        if (retrieval.status === 'insufficient_sources') {
          // BR-26: report missing data; switching to plain chat is the user's explicit choice.
          yield frame({ type: 'sources', status: 'insufficient_sources', documentId: dto.rag.documentId, version: dto.rag.version, sources: [] });
          yield frame({ type: 'complete', finishReason: 'insufficient_sources', citations: [], invalidCitations: 0 });
          outcome = 'completed';
          return;
        }
      }
      // Sources are sent once, so they wait until the model shows whether they answer the question.
      let held = !!dto.rag;
      const okSources = () => frame({ type: 'sources', status: 'ok', documentId: dto.rag!.documentId, version: dto.rag!.version, sources });
      // Documents must never be able to trigger tools (BR-26), so RAG answers get no tools.
      const tools = dto.rag ? [] : [...this.tools];
      const request: AiRequest = {
        requestId: dto.requestId,
        ownerId,
        instructions: dto.rag ? RAG_INSTRUCTIONS : tools.length
          ? [CHAT_INSTRUCTIONS, CALENDAR_INSTRUCTIONS, toolDateContext(new Date())].join('\n') : CHAT_INSTRUCTIONS,
        messages: dto.rag && retrieval?.status === 'ok'
          ? buildRagMessages(dto.prompt, retrieval.contexts, dto.history) : buildChatMessages(dto.prompt, dto.history),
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
          if (held) {
            const state = noSourceState(answer);
            if (state !== 'answer') continue;
            held = false;
            yield okSources();
            partial = true;
            yield frame({ type: 'delta', text: answer });
            continue;
          }
          partial = true;
          yield frame({ type: 'delta', text: event.text });
        } else if (event.type === 'tool_call') {
          if (toolCalls.length >= CHAT_LIMITS.maxToolCalls) throw new ChatFailure('TOO_MANY_TOOL_CALLS');
          // Adapters validate too; re-checking keeps the allowlist authoritative at the chat boundary.
          let args = validateToolCall(info.id, tools, event.name, event.arguments);
          if (event.name === CALENDAR_DRAFT_TOOL.name) args = groundCalendarDraft(args, dto.prompt,
            (dto.history ?? []).filter((turn) => turn.role === 'user').map((turn) => turn.text), new Date());
          toolCalls.push({ callId: event.callId, name: event.name, arguments: args });
        } else {
          finishReason = event.finishReason;
        }
      }
      if (!finishReason) throw new ChatFailure('STREAM_INTERRUPTED', !partial);
      if (held) {
        if (noSourceState(answer) === 'no_source') {
          yield frame({ type: 'sources', status: 'insufficient_sources', documentId: dto.rag!.documentId, version: dto.rag!.version, sources: [] });
          yield frame({ type: 'complete', finishReason: 'insufficient_sources', citations: [], invalidCitations: 0 });
          outcome = 'completed';
          return;
        }
        yield okSources();
        if (answer) yield frame({ type: 'delta', text: answer });
      }
      for (const call of toolCalls) yield frame({ type: 'tool_call', ...call });
      const { citations, invalid } = dto.rag ? extractCitations(answer, sources) : { citations: [], invalid: 0 };
      yield frame({ type: 'complete', finishReason, citations, invalidCitations: invalid });
      outcome = 'completed';
    } catch (error) {
      outcome = partial ? 'failed_after_data' : 'failed_before_data';
      if (signal.aborted) return;
      const described = describeError(error, partial);
      // The last admitted attempt of this requestId cannot be retried, whatever the cause.
      if (!release.retriesLeft) described.retryable = false;
      yield frame({ type: 'error', ...described });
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
