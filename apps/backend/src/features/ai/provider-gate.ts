import { Redis } from 'ioredis';
import { AiProviderError } from './ai-provider.error.js';
import type { AiProviderId } from './ai.types.js';

export const MIN_COOLDOWN_MS = 60_000;
/** A quota with unknown reset is probed again after this long even if no operator resumed it. */
export const UNKNOWN_RESET_MS = 24 * 60 * 60 * 1000;
/** How stale the local copy may get before `status()` asks the shared store again in the background. */
const REFRESH_MS = 5_000;

type GateReason = 'RATE_LIMITED' | 'QUOTA_EXHAUSTED';
interface GateState {
  blockedUntil: number;
  reason: GateReason;
}

/**
 * Shared cooldown state (week 5): the API (chat) and the worker (calendar drafts, embeddings) call the
 * same provider account, so a 429/quota seen by one must stop the other. Implementations throw when
 * unavailable; the gate then refuses the call (fail closed, E-56).
 */
export interface ProviderGateStore {
  load(key: string): Promise<GateState | null>;
  /** Keeps the later of the stored and the given block (never shortens). */
  block(key: string, state: GateState, now: number): Promise<void>;
  clear(key: string): Promise<void>;
  disconnect?(): void;
}

// until = -1 means "reset unknown". The key always expires, so an abandoned block cannot pause forever.
const BLOCK = `
local current = redis.call('GET', KEYS[1])
if current then
  local until_ = tonumber(cjson.decode(current)['until'])
  local next_ = tonumber(ARGV[2])
  if until_ == -1 or (next_ ~= -1 and until_ >= next_) then return 0 end
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3])
return 1`;

export class RedisGateStore implements ProviderGateStore {
  private connection?: Redis;
  private connecting?: Promise<void>;
  constructor(private readonly url: string) {}

  async load(key: string): Promise<GateState | null> {
    const raw = await (await this.redis()).get(`lens-ai:gate:${key}`);
    if (!raw) return null;
    const value = JSON.parse(raw) as { until?: unknown; reason?: unknown };
    if (typeof value.until !== 'number' || (value.reason !== 'RATE_LIMITED' && value.reason !== 'QUOTA_EXHAUSTED')) throw new Error('GATE_STATE_INVALID');
    return { blockedUntil: value.until === -1 ? Infinity : value.until, reason: value.reason };
  }

  async block(key: string, state: GateState, now: number): Promise<void> {
    const until = state.blockedUntil === Infinity ? -1 : Math.ceil(state.blockedUntil);
    const ttl = until === -1 ? UNKNOWN_RESET_MS : Math.max(1, until - now);
    await (await this.redis()).eval(BLOCK, 1, `lens-ai:gate:${key}`, JSON.stringify({ until, reason: state.reason }), until, ttl);
  }

  async clear(key: string): Promise<void> {
    await (await this.redis()).del(`lens-ai:gate:${key}`);
  }

  private async redis(): Promise<Redis> {
    if (!this.connection) {
      this.connection = new Redis(this.url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2000 });
      this.connection.on('error', () => { /* Errors can contain the connection URL; never log them. */ });
    }
    if (this.connection.status === 'wait' || this.connection.status === 'end') {
      this.connecting ??= this.connection.connect().finally(() => { this.connecting = undefined; });
    }
    if (this.connecting) await this.connecting;
    return this.connection;
  }

  disconnect() {
    this.connection?.disconnect();
  }
}

/**
 * Provider/model cooldown (BR-43): after a 429 nobody calls the provider again until
 * max(60 s, retry hint) + jitter has passed; a quota with unknown reset stays paused until an
 * operator resumes it. With a store the state is shared by every process: `sync()` runs before each
 * provider call, `status()` reads the local copy and refreshes it in the background.
 */
export class ProviderGate {
  private readonly states = new Map<string, GateState>();
  private readonly syncedAt = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now, private readonly random: () => number = Math.random,
    private readonly store?: ProviderGateStore) {}

  /** Adopts the shared state. A store failure refuses the call instead of guessing that the provider is open. */
  async sync(provider: AiProviderId, model: string): Promise<void> {
    if (!this.store) return;
    const k = key(provider, model);
    let shared: GateState | null;
    try {
      shared = await this.store.load(k);
    } catch {
      throw new AiProviderError('UNAVAILABLE', provider, 'Provider gate store unavailable.');
    }
    this.syncedAt.set(k, this.now());
    if (shared) this.states.set(k, shared); else this.states.delete(k);
  }

  check(provider: AiProviderId, model: string): void {
    const state = this.states.get(key(provider, model));
    if (!state) return;
    const now = this.now();
    if (state.blockedUntil === Infinity) throw new AiProviderError('QUOTA_EXHAUSTED', provider, 'Provider quota paused; reset unknown.');
    if (now < state.blockedUntil) throw new AiProviderError('COOLDOWN', provider, 'Provider cooling down.', state.blockedUntil - now);
    this.states.delete(key(provider, model));
  }

  /** Local state changes at once; the shared write is awaited by the gateway but never masks the provider error. */
  record(error: AiProviderError, model: string): Promise<void> {
    if (error.code !== 'RATE_LIMITED' && error.code !== 'QUOTA_EXHAUSTED') return Promise.resolve();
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
    if (previous && previous.blockedUntil >= blockedUntil) return Promise.resolve();
    const state: GateState = { blockedUntil, reason: error.code };
    this.states.set(k, state);
    return this.store ? this.store.block(k, state, now).catch(() => undefined) : Promise.resolve();
  }

  /** Operator action. Throws when the shared state could not be cleared, so the caller never reports a false resume. */
  resume(provider: AiProviderId, model: string): Promise<void> {
    const k = key(provider, model);
    if (!this.store) { this.states.delete(k); return Promise.resolve(); }
    return this.store.clear(k).then(() => { this.states.delete(k); });
  }

  status(provider: AiProviderId, model: string): { blocked: false } | { blocked: true; reason: GateReason; retryAt?: Date } {
    const k = key(provider, model);
    if (this.store && this.now() - (this.syncedAt.get(k) ?? -Infinity) > REFRESH_MS) {
      this.syncedAt.set(k, this.now());
      void this.sync(provider, model).catch(() => undefined);
    }
    const state = this.states.get(k);
    if (!state || (state.blockedUntil !== Infinity && state.blockedUntil <= this.now())) return { blocked: false };
    return { blocked: true, reason: state.reason, retryAt: state.blockedUntil === Infinity ? undefined : new Date(state.blockedUntil) };
  }

  disconnect() {
    this.store?.disconnect?.();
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
