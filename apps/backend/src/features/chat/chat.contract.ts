import type { AiFinishReason } from '../ai/ai.types.js';

/**
 * Chat stream envelope v1 (owner: Thanh). Server → mobile over text/event-stream:
 * `event: <type>`, `id: <seq>`, `data: <JSON envelope>`, blank line. Every envelope carries the
 * request ID and a gap-free sequence so the client can reject reordered or foreign frames.
 * Exactly one terminal frame (`complete` or `error`) ends a stream.
 */
export const CHAT_STREAM_VERSION = 1 as const;

export interface ChatSourceRef {
  chunkId: string;
  page: number;
}

export type ChatFinishReason = AiFinishReason | 'insufficient_sources';

export type ChatEnvelope =
  | { v: 1; type: 'accepted'; requestId: string; seq: number; provider: string; model: string }
  /** Retrieved sources for this answer only; the citation allowlist is exactly this list. */
  | { v: 1; type: 'sources'; requestId: string; seq: number; status: 'ok' | 'insufficient_sources'; documentId: string; version: number; sources: ChatSourceRef[] }
  | { v: 1; type: 'delta'; requestId: string; seq: number; text: string }
  /** Proposals only; emitted just before `complete`, never from a stream that later fails. */
  | { v: 1; type: 'tool_call'; requestId: string; seq: number; callId: string; name: string; arguments: Record<string, unknown> }
  | { v: 1; type: 'complete'; requestId: string; seq: number; finishReason: ChatFinishReason; citations: ChatSourceRef[]; invalidCitations: number }
  | { v: 1; type: 'error'; requestId: string; seq: number; code: string; retryable: boolean; partial: boolean; retryAfterMs?: number };

export type ChatEnvelopeType = ChatEnvelope['type'];

/** Spec §2 Chat plus RAG limits: rejected, never truncated. */
export const CHAT_LIMITS = Object.freeze({
  promptChars: 12_000,
  historyMessages: 12,
  historyChars: 12_000,
  historyBytes: 24_000,
  answerChars: 100_000,
  concurrentPerOwner: 1,
  perMinute: 10,
  perDay: 50,
  /** BR-08: at most two retries of the same request before any data reached the client. */
  retriesBeforeData: 2,
  replayWindowMs: 24 * 60 * 60 * 1000,
  maxToolCalls: 5,
});

/** First output of the model when no retrieved source answers the question. Never sent to clients. */
export const NO_SOURCE_MARKER = '[[no-source]]';

/** Citation marker the model is instructed to use: `[[v3:p2:c1]]`. */
export const CITATION_MARKER = /\[\[([A-Za-z0-9:_-]{1,80})\]\]/g;
