import { AiProviderError } from './ai-provider.error.js';
import type { AiProviderId } from './ai.types.js';

export const MIN_COOLDOWN_MS = 60_000;

interface GateState {
  blockedUntil: number;
  reason: 'RATE_LIMITED' | 'QUOTA_EXHAUSTED';
}

/**
 * Shared provider/model cooldown (BR-43): after a 429 nobody calls the provider again until
 * max(60 s, retry hint) + jitter has passed; a quota with unknown reset stays paused until an
 * operator resumes it. In-memory per process for now; must move to Redis (fail closed) before
 * API and worker both call providers.
 */
export class ProviderGate {
  private readonly states = new Map<string, GateState>();

  constructor(private readonly now: () => number = Date.now, private readonly random: () => number = Math.random) {}

  check(provider: AiProviderId, model: string): void {
    const state = this.states.get(key(provider, model));
    if (!state) return;
    const now = this.now();
    if (state.blockedUntil === Infinity) throw new AiProviderError('QUOTA_EXHAUSTED', provider, 'Provider quota paused; reset unknown.');
    if (now < state.blockedUntil) throw new AiProviderError('COOLDOWN', provider, 'Provider cooling down.', state.blockedUntil - now);
    this.states.delete(key(provider, model));
  }

  record(error: AiProviderError, model: string): void {
    if (error.code !== 'RATE_LIMITED' && error.code !== 'QUOTA_EXHAUSTED') return;
    const now = this.now();
    let blockedUntil: number;
    if (error.code === 'QUOTA_EXHAUSTED' && error.retryAfterMs === undefined) blockedUntil = Infinity;
    else {
      const base = error.code === 'RATE_LIMITED' ? Math.max(MIN_COOLDOWN_MS, error.retryAfterMs ?? 0) : error.retryAfterMs ?? 0;
      blockedUntil = now + base + Math.floor(base * 0.25 * this.random());
    }
    const k = key(error.provider, model);
    const previous = this.states.get(k);
    // Never shorten an existing block (a later, smaller hint must not reopen early).
    if (!previous || previous.blockedUntil < blockedUntil) this.states.set(k, { blockedUntil, reason: error.code });
  }

  resume(provider: AiProviderId, model: string): void {
    this.states.delete(key(provider, model));
  }

  status(provider: AiProviderId, model: string): { blocked: false } | { blocked: true; reason: GateState['reason']; retryAt?: Date } {
    const state = this.states.get(key(provider, model));
    if (!state || (state.blockedUntil !== Infinity && state.blockedUntil <= this.now())) return { blocked: false };
    return { blocked: true, reason: state.reason, retryAt: state.blockedUntil === Infinity ? undefined : new Date(state.blockedUntil) };
  }
}

function key(provider: AiProviderId, model: string) {
  return `${provider}:${model}`;
}

/** Milliseconds until the next midnight in `timeZone` (Gemini daily quota resets at Pacific midnight). */
export function msUntilMidnight(timeZone: string, now = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(now));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsed = ((get('hour') * 60 + get('minute')) * 60 + get('second')) * 1000 + (now % 1000);
  return 24 * 3_600_000 - elapsed;
}
