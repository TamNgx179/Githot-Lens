import { AiProviderError } from '../ai-provider.error.js';
import type { AiEvent, AiFinishReason, AiProvider, AiRequest, EmbeddingProvider } from '../ai.types.js';
import { parseSse } from '../stream/sse.js';
import { MAX_TOOL_CALLS_PER_RESPONSE, validateToolCall } from '../tool-calls.js';
import { msUntilMidnight } from '../provider-gate.js';
import { bodyChunks, type FetchLike, genericStatusCode, networkError, readErrorBody, retryAfterMs, statusError } from './http-errors.js';

export interface GeminiSettings {
  apiKey: string;
  model: string;
  embeddingModel?: string;
  baseUrl: string;
}

interface GeminiPart { text?: string; functionCall?: { name?: string; args?: unknown } }
interface GeminiChunk {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

const SAFETY_REASONS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'IMAGE_SAFETY']);
const EMBED_BATCH = 100;

/**
 * Gemini API (AI Studio key) over REST + SSE. Local/dev provider: only synthetic or public
 * data may reach the Free tier (spec §2, BR-43, E-68); that gate lives in the callers' consent flow.
 */
export class GeminiAdapter implements AiProvider, EmbeddingProvider {
  readonly id = 'gemini' as const;
  readonly model: string;

  constructor(private readonly settings: GeminiSettings, private readonly fetchFn: FetchLike = fetch) {
    this.model = settings.model;
  }

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    const url = `${this.settings.baseUrl}/models/${encodeURIComponent(this.settings.model)}:streamGenerateContent?alt=sse`;
    const body = {
      systemInstruction: { parts: [{ text: request.instructions }] },
      contents: request.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
      ...(request.tools?.length ? { tools: [{ functionDeclarations: request.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }] } : {}),
      ...(request.maxOutputTokens ? { generationConfig: { maxOutputTokens: request.maxOutputTokens } } : {}),
    };
    const response = await this.post(url, body, signal);
    let finish: AiFinishReason = 'stop';
    let usage: { inputTokens?: number; outputTokens?: number } | undefined;
    let toolCalls = 0;
    for await (const message of parseSse(bodyChunks(response))) {
      let chunk: GeminiChunk;
      try { chunk = JSON.parse(message.data) as GeminiChunk; } catch { throw new AiProviderError('INVALID_OUTPUT', this.id, 'Malformed stream chunk.'); }
      if (chunk.promptFeedback?.blockReason) throw new AiProviderError('SAFETY_BLOCKED', this.id, 'Prompt blocked by provider safety.');
      const candidate = chunk.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (part.text) yield { type: 'delta', text: part.text };
        if (part.functionCall) {
          if (++toolCalls > MAX_TOOL_CALLS_PER_RESPONSE) throw new AiProviderError('TOO_MANY_TOOL_CALLS', this.id, 'Too many tool calls.');
          const name = part.functionCall.name ?? '';
          const args = validateToolCall(this.id, request.tools, name, part.functionCall.args ?? {});
          finish = 'tool_calls';
          yield { type: 'tool_call', callId: `${request.requestId}:tool:${toolCalls}`, name, arguments: args };
        }
      }
      const reason = candidate?.finishReason;
      if (reason && SAFETY_REASONS.has(reason)) throw new AiProviderError('SAFETY_BLOCKED', this.id, 'Response blocked by provider safety.');
      if (reason === 'MAX_TOKENS') finish = 'length';
      else if (reason && reason !== 'STOP' && reason !== 'FINISH_REASON_UNSPECIFIED') finish = finish === 'tool_calls' ? finish : 'other';
      if (chunk.usageMetadata) usage = { inputTokens: chunk.usageMetadata.promptTokenCount, outputTokens: chunk.usageMetadata.candidatesTokenCount };
    }
    yield { type: 'complete', finishReason: finish, usage, model: this.model };
  }

  async embed(texts: string[], purpose: 'document' | 'query', signal: AbortSignal): Promise<number[][]> {
    const model = this.settings.embeddingModel;
    if (!model) throw new AiProviderError('NOT_CONFIGURED', this.id, 'GEMINI_EMBEDDING_MODEL missing.');
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const url = `${this.settings.baseUrl}/models/${encodeURIComponent(model)}:batchEmbedContents`;
      const response = await this.post(url, {
        requests: batch.map((text) => ({
          model: `models/${model}`,
          content: { parts: [{ text }] },
          taskType: purpose === 'document' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY',
        })),
      }, signal);
      const json = await response.json().catch(() => undefined) as { embeddings?: { values?: number[] }[] } | undefined;
      const values = json?.embeddings?.map((e) => e.values);
      if (!values || values.length !== batch.length || values.some((v) => !Array.isArray(v) || v.length === 0)) {
        throw new AiProviderError('INVALID_OUTPUT', this.id, 'Malformed embedding response.');
      }
      vectors.push(...(values as number[][]));
    }
    return vectors;
  }

  private async post(url: string, body: unknown, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.settings.apiKey },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw networkError(this.id, error, signal);
    }
    if (response.ok) return response;
    throw await this.httpError(response);
  }

  private async httpError(response: Response): Promise<AiProviderError> {
    const header = retryAfterMs(response.headers.get('retry-after'));
    const json = await readErrorBody(response) as { error?: { status?: string; details?: Record<string, unknown>[] } } | undefined;
    const details = json?.error?.details ?? [];
    if (response.status === 429) {
      const violations = details.flatMap((d) => (d.violations as { quotaId?: string }[] | undefined) ?? []);
      // Per-day quota resets at Pacific midnight; we do not fake a 60 s recovery (BR-43).
      if (violations.some((v) => /PerDay/i.test(v.quotaId ?? ''))) return statusError(this.id, 429, 'QUOTA_EXHAUSTED', msUntilMidnight('America/Los_Angeles'));
      const delay = details.map((d) => d.retryDelay).find((v): v is string => typeof v === 'string');
      const hinted = delay && /^\d+(\.\d+)?s$/.test(delay) ? Number.parseFloat(delay) * 1000 : undefined;
      return statusError(this.id, 429, 'RATE_LIMITED', hinted ?? header);
    }
    if (response.status === 400 && json?.error?.status === 'FAILED_PRECONDITION') return statusError(this.id, 400, 'NOT_ELIGIBLE');
    return statusError(this.id, response.status, genericStatusCode(response.status), header);
  }
}
