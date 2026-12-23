import type { AiProviderId } from './ai.types.js';

/**
 * Provider-neutral error codes. Callers decide retries from `retryable`; adapters never retry
 * on their own and never switch provider (spec BR-44, E-16, E-69).
 */
export type AiErrorCode =
  | 'NOT_CONFIGURED' // missing key/credential/model: fail closed
  | 'AUTH_REQUIRED' // credential dead/revoked: a person must log in again
  | 'NOT_ELIGIBLE' // account/plan/region not allowed
  | 'RATE_LIMITED' // short-window limit; retry after cooldown
  | 'QUOTA_EXHAUSTED' // daily/plan budget used up; retry only after a known reset
  | 'COOLDOWN' // Lens gate refused before calling the provider
  | 'BUDGET_EXCEEDED' // Lens daily budget (user or provider/model) used up; retryAfterMs = window reset
  | 'SAFETY_BLOCKED' // never retried, never sent to another provider
  | 'INVALID_INPUT'
  | 'INVALID_OUTPUT' // malformed stream / tool call outside allowlist or schema
  | 'TOO_MANY_TOOL_CALLS' // E-17: over the per-response cap; the whole set is rejected, never truncated
  | 'TIMEOUT'
  | 'ABORTED'
  | 'UNAVAILABLE'; // 5xx / network

const RETRYABLE: ReadonlySet<AiErrorCode> = new Set(['RATE_LIMITED', 'TIMEOUT', 'UNAVAILABLE']);

export class AiProviderError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly code: AiErrorCode,
    readonly provider: AiProviderId,
    message: string,
    readonly retryAfterMs?: number,
    /** True once any delta was emitted: a partial stream is never retried or stitched (BR-08). */
    readonly partial = false,
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.retryable = RETRYABLE.has(code) && !partial;
  }

  withPartial(): AiProviderError {
    return new AiProviderError(this.code, this.provider, this.message, this.retryAfterMs, true);
  }
}

/** Parses Retry-After (seconds or HTTP date) into milliseconds; undefined when absent/invalid. */
export function retryAfterMs(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
