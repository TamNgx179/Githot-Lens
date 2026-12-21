import { ChatError, type ChatSourceRef, type ChatStreamEvent, type ChatTransport, type ChatTransportInput } from '../types/chat.types';
import { parseSse, readStream } from './sse-parser';

/**
 * Mirror of the backend envelope v1 (apps/backend/src/features/chat/chat.contract.ts). Kept as a
 * local copy so the mobile bundle never resolves server modules; contract tests pin both sides.
 */
type Envelope =
  | { v: 1; type: 'accepted'; requestId: string; seq: number; provider: string; model: string }
  | { v: 1; type: 'sources'; requestId: string; seq: number; status: 'ok' | 'insufficient_sources'; documentId: string; version: number; sources: ChatSourceRef[] }
  | { v: 1; type: 'delta'; requestId: string; seq: number; text: string }
  | { v: 1; type: 'tool_call'; requestId: string; seq: number; callId: string; name: string; arguments: Record<string, unknown> }
  | { v: 1; type: 'complete'; requestId: string; seq: number; finishReason: string; citations: ChatSourceRef[]; invalidCitations: number }
  | { v: 1; type: 'error'; requestId: string; seq: number; code: string; retryable: boolean; partial: boolean; retryAfterMs?: number };

const TYPES: ReadonlySet<string> = new Set(['accepted', 'sources', 'delta', 'tool_call', 'complete', 'error']);
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Minimal fetch shape; production passes `fetch` from 'expo/fetch', which streams response bodies. */
export type StreamingFetch = (url: string, init: {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
  credentials: 'omit';
}) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> } } | null;
}>;

export interface ChatHttpTransportOptions {
  baseUrl: string;
  /** Root/session owner supplies a fresh access token; this transport never stores or refreshes it. */
  getAccessToken(): Promise<string | null>;
  fetch: StreamingFetch;
  /** `__DEV__` from the root; plain http is allowed only for local development servers. */
  allowInsecureHttp?: boolean;
}

/** Server error carrying the server-provided retry hint; ChatService persists only `code`. */
export class ChatHttpError extends ChatError {
  constructor(code: string, readonly status: number, readonly retryAfterMs?: number) {
    super(code);
  }
}

function normalizeBaseUrl(baseUrl: string, allowInsecureHttp: boolean): string {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' && !(allowInsecureHttp && url.protocol === 'http:')) throw new ChatError('CHAT_REQUIRES_HTTPS');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new ChatError('INVALID_API_URL');
  return baseUrl.replace(/\/$/, '');
}

function httpCode(status: number, body: unknown): string {
  const code = body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string' ? (body as { code: string }).code : '';
  if (ERROR_CODE.test(code)) return code;
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 409) return 'REQUEST_CONFLICT';
  if (status === 413) return 'PROMPT_TOO_LONG';
  if (status === 429) return 'CHAT_RATE_LIMITED';
  return status >= 500 ? 'CHAT_UNAVAILABLE' : 'CHAT_REJECTED';
}

function retryHint(body: unknown): number | undefined {
  const value = body && typeof body === 'object' ? (body as { retryAfterMs?: unknown }).retryAfterMs : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Strict envelope check: unknown fields are tolerated, wrong types/requestId/sequence are not. */
export function parseEnvelope(raw: string, requestId: string, expectedSeq: number): Envelope {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ChatError('INVALID_STREAM'); }
  if (!value || typeof value !== 'object') throw new ChatError('INVALID_STREAM');
  const envelope = value as Record<string, unknown>;
  if (envelope.v !== 1 || typeof envelope.type !== 'string' || !TYPES.has(envelope.type)) throw new ChatError('INVALID_STREAM');
  if (envelope.requestId !== requestId || envelope.seq !== expectedSeq) throw new ChatError('INVALID_STREAM');
  switch (envelope.type) {
    case 'accepted':
      if (typeof envelope.model !== 'string' || typeof envelope.provider !== 'string') throw new ChatError('INVALID_STREAM');
      break;
    case 'sources':
      if ((envelope.status !== 'ok' && envelope.status !== 'insufficient_sources') || typeof envelope.documentId !== 'string' ||
        !Number.isInteger(envelope.version) || !Array.isArray(envelope.sources)) throw new ChatError('INVALID_STREAM');
      break;
    case 'delta':
      if (typeof envelope.text !== 'string') throw new ChatError('INVALID_STREAM');
      break;
    case 'tool_call':
      if (typeof envelope.callId !== 'string' || typeof envelope.name !== 'string' || !envelope.arguments ||
        typeof envelope.arguments !== 'object' || Array.isArray(envelope.arguments)) throw new ChatError('INVALID_STREAM');
      break;
    case 'complete':
      if (typeof envelope.finishReason !== 'string' || !Array.isArray(envelope.citations)) throw new ChatError('INVALID_STREAM');
      break;
    case 'error':
      if (typeof envelope.code !== 'string' || !ERROR_CODE.test(envelope.code)) throw new ChatError('INVALID_STREAM');
      break;
  }
  return envelope as unknown as Envelope;
}

/**
 * ChatTransport over POST /v1/chat/stream. Maps envelope frames to ChatStreamEvent and server
 * refusals to ChatError codes. It never retries: BR-08 retries are a user/queue decision made
 * with the request ID, and a partial stream is never stitched.
 */
export function createChatHttpTransport(options: ChatHttpTransportOptions): ChatTransport {
  const base = normalizeBaseUrl(options.baseUrl, options.allowInsecureHttp ?? false);
  return {
    async *stream(input: ChatTransportInput, signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
      if (!input.disclosureVersion) throw new ChatError('CONSENT_REQUIRED');
      const token = await options.getAccessToken();
      if (!token) throw new ChatError('AUTH_REQUIRED');
      if (signal.aborted) throw new ChatError('CANCELLED');
      const response = await options.fetch(`${base}/v1/chat/stream`, {
        method: 'POST',
        credentials: 'omit',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'X-Lens-Client': 'mobile',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: input.requestId,
          conversationId: input.conversationId,
          prompt: input.prompt,
          ...(input.history?.length ? { history: input.history.map(({ role, text }) => ({ role, text })) } : {}),
          consent: { id: input.consentId, disclosureVersion: input.disclosureVersion, dataClass: input.dataClass,
            ...(input.providerId ? { providerId: input.providerId } : {}) },
          ...(input.rag ? { rag: { documentId: input.rag.documentId, version: input.rag.version } } : {}),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new ChatHttpError(httpCode(response.status, body), response.status, retryHint(body));
      }
      if (!(response.headers.get('content-type') ?? '').startsWith('text/event-stream') || !response.body) {
        throw new ChatError('INVALID_STREAM');
      }
      let seq = 0;
      for await (const message of parseSse(readStream(response.body.getReader(), signal))) {
        const envelope = parseEnvelope(message.data, input.requestId, seq);
        if (message.event !== undefined && message.event !== envelope.type) throw new ChatError('INVALID_STREAM');
        seq += 1;
        switch (envelope.type) {
          case 'accepted':
            yield { type: 'accepted', model: envelope.model };
            break;
          case 'sources':
            yield { type: 'sources', status: envelope.status, documentId: envelope.documentId, version: envelope.version, sources: envelope.sources };
            break;
          case 'delta':
            yield { type: 'delta', text: envelope.text };
            break;
          case 'tool_call':
            yield { type: 'tool_call', callId: envelope.callId, name: envelope.name, arguments: envelope.arguments };
            break;
          case 'complete':
            yield { type: 'complete', finishReason: envelope.finishReason, citations: envelope.citations };
            return;
          case 'error':
            throw new ChatHttpError(envelope.code, 200, envelope.retryAfterMs);
        }
      }
      // Stream ended without a terminal frame: ChatService records STREAM_INTERRUPTED and keeps the partial answer.
    },
  };
}
