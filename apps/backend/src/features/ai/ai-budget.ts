import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AiProviderError } from './ai-provider.error.js';
import type { AiProviderId, AiRequest, EmbeddingProvider } from './ai.types.js';
import type { ProviderGate } from './provider-gate.js';
import type { AiUsageMeter } from './ai-usage.js';

/**
 * Lens-side AI budget (BR-43, E-16): request size caps plus daily call counters shared by
 * user and provider/model. Provider quotas (AI Studio RPM/RPD, ChatGPT plan) are separate and
 * still enforced by ProviderGate; this budget only makes Lens stop earlier, never later.
 */
export interface AiBudgetPolicy {
  /** Sum of instructions + message characters per request (RAG ≤50.000 + question/history). */
  maxInputChars: number;
  /** Used when the caller does not ask for an output cap. */
  defaultOutputTokens: number;
  /** Requests asking for more are rejected, not silently truncated. */
  maxOutputTokens: number;
  /** Calls per day per provider/model for the whole deployment; 0 = no Lens cap. */
  providerCallsPerDay: number;
  /** Calls per day per Lens owner across devices; 0 = no Lens cap. */
  userCallsPerDay: number;
}

export const DEFAULT_BUDGET: AiBudgetPolicy = {
  maxInputChars: 60_000,
  defaultOutputTokens: 1_024,
  maxOutputTokens: 4_096,
  providerCallsPerDay: 0,
  userCallsPerDay: 0,
};

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BudgetDecision {
  allowed: boolean;
  /** Time until the window resets; known because Lens owns the window. */
  retryAfterMs: number;
}

/** Atomic fixed-window counter. Implementations must fail closed (throw) when unavailable. */
export interface AiBudgetStore {
  consume(key: string, cost: number, limit: number, windowMs: number): Promise<BudgetDecision>;
  /** Gives back a reservation when a later scope refused, so a refused call costs nothing. */
  release(key: string, cost: number): Promise<void>;
  disconnect?(): void;
}

/** Single-process store for tests and local dev without Redis. */
export class MemoryBudgetStore implements AiBudgetStore {
  private readonly windows = new Map<string, { used: number; resetAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  async consume(key: string, cost: number, limit: number, windowMs: number): Promise<BudgetDecision> {
    const now = this.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { used: 0, resetAt: now + windowMs };
      this.windows.set(key, window);
    }
    if (window.used + cost > limit) return { allowed: false, retryAfterMs: window.resetAt - now };
    window.used += cost;
    return { allowed: true, retryAfterMs: 0 };
  }

  async release(key: string, cost: number): Promise<void> {
    const window = this.windows.get(key);
    if (window) window.used = Math.max(0, window.used - cost);
  }
}

// Reserve only when the whole cost fits, so a refused call never consumes budget.
const CONSUME = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local cost = tonumber(ARGV[1])
if used + cost > tonumber(ARGV[2]) then
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then ttl = tonumber(ARGV[3]) end
  return {0, ttl}
end
redis.call('INCRBY', KEYS[1], cost)
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
return {1, 0}`;

const RELEASE = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used > 0 then redis.call('DECRBY', KEYS[1], math.min(used, tonumber(ARGV[1]))) end
return 1`;

/** Shared across API and worker. Redis errors surface as UNAVAILABLE (fail closed, E-56). */
export class RedisBudgetStore implements AiBudgetStore {
  private connection?: Redis;
  private connecting?: Promise<void>;
  constructor(private readonly url: string) {}

  async consume(key: string, cost: number, limit: number, windowMs: number): Promise<BudgetDecision> {
    const redis = await this.redis();
    const [allowed, ttl] = await redis.eval(CONSUME, 1, `lens-ai:budget:${key}`, cost, limit, windowMs) as [number, number];
    return { allowed: allowed === 1, retryAfterMs: allowed === 1 ? 0 : Math.max(0, ttl) };
  }

  async release(key: string, cost: number): Promise<void> {
    await (await this.redis()).eval(RELEASE, 1, `lens-ai:budget:${key}`, cost);
  }

  private async redis(): Promise<Redis> {
    if (!this.connection) {
      this.connection = new Redis(this.url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
      this.connection.on('error', () => { /* No URLs or credential-bearing error messages logged. */ });
    }
    // Concurrent first calls share one connect; otherwise the second sees "connecting" and fails.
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

export class AiBudget implements OnModuleDestroy {
  constructor(readonly policy: AiBudgetPolicy = DEFAULT_BUDGET, private readonly store: AiBudgetStore = new MemoryBudgetStore()) {}

  /** Validates size caps and returns the output cap to send to the provider. */
  limitRequest(provider: AiProviderId, request: AiRequest): number {
    const chars = request.instructions.length + request.messages.reduce((sum, m) => sum + m.text.length, 0);
    if (chars > this.policy.maxInputChars) throw new AiProviderError('INVALID_INPUT', provider, 'Request exceeds input budget.');
    const asked = request.maxOutputTokens ?? this.policy.defaultOutputTokens;
    if (!Number.isInteger(asked) || asked < 1 || asked > this.policy.maxOutputTokens) {
      throw new AiProviderError('INVALID_INPUT', provider, 'Requested output exceeds budget.');
    }
    return asked;
  }

  /**
   * Counts `cost` calls (chat turn, tool round, retry or embedding batch all count, BR-43).
   * User scope is checked first so one owner cannot burn the shared provider budget.
   */
  async consume(provider: AiProviderId, model: string, ownerId: string | undefined, cost = 1): Promise<void> {
    const scopes: [string, number][] = [];
    if (ownerId && this.policy.userCallsPerDay > 0) scopes.push([`user:${ownerId}:${provider}`, this.policy.userCallsPerDay]);
    if (this.policy.providerCallsPerDay > 0) scopes.push([`provider:${provider}:${model}`, this.policy.providerCallsPerDay]);
    const reserved: string[] = [];
    try {
      for (const [key, limit] of scopes) {
        let decision: BudgetDecision;
        try {
          decision = await this.store.consume(key, cost, limit, DAY_MS);
        } catch {
          throw new AiProviderError('UNAVAILABLE', provider, 'Budget store unavailable.');
        }
        if (!decision.allowed) throw new AiProviderError('BUDGET_EXCEEDED', provider, 'Lens AI budget used up.', decision.retryAfterMs);
        reserved.push(key);
      }
    } catch (error) {
      // Best effort: a failed release only over-counts, which is the safe direction.
      for (const key of reserved) await this.store.release(key, cost).catch(() => undefined);
      throw error;
    }
  }

  onModuleDestroy() {
    this.store.disconnect?.();
  }
}

/**
 * Every embedding HTTP batch counts against the provider budget like a chat call. With a gate the
 * embedding model obeys the same shared cooldown/quota pause as chat (a 429 is never hammered).
 */
export class BudgetedEmbeddingProvider implements EmbeddingProvider {
  readonly id: AiProviderId;
  readonly model: string;
  constructor(private readonly inner: EmbeddingProvider, private readonly budget: AiBudget, private readonly batchSize = 100,
    private readonly gate?: ProviderGate, private readonly usage?: AiUsageMeter) {
    this.id = inner.id;
    this.model = inner.model;
  }

  async embed(texts: string[], purpose: 'document' | 'query', signal: AbortSignal): Promise<number[][]> {
    if (this.gate) {
      await this.gate.sync(this.id, this.model);
      this.gate.check(this.id, this.model);
    }
    const batches = Math.max(1, Math.ceil(texts.length / this.batchSize));
    await this.budget.consume(this.id, this.model, undefined, batches);
    const started = performance.now();
    try {
      const vectors = await this.inner.embed(texts, purpose, signal);
      void this.usage?.record(this.id, this.model, { embedBatches: batches, embedTexts: texts.length, latencyMs: performance.now() - started });
      return vectors;
    } catch (error) {
      void this.usage?.record(this.id, this.model, { embedBatches: batches, error: error instanceof AiProviderError ? error.code : 'OTHER' });
      if (this.gate && error instanceof AiProviderError) await this.gate.record(error, this.model);
      throw error;
    }
  }
}

export function readBudgetPolicy(env: NodeJS.ProcessEnv = process.env): AiBudgetPolicy {
  const read = (name: string, fallback: number) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} phải là số nguyên ≥ 0.`);
    return value;
  };
  const policy: AiBudgetPolicy = {
    maxInputChars: read('AI_MAX_INPUT_CHARS', DEFAULT_BUDGET.maxInputChars),
    defaultOutputTokens: read('AI_DEFAULT_OUTPUT_TOKENS', DEFAULT_BUDGET.defaultOutputTokens),
    maxOutputTokens: read('AI_MAX_OUTPUT_TOKENS', DEFAULT_BUDGET.maxOutputTokens),
    providerCallsPerDay: read('AI_PROVIDER_CALLS_PER_DAY', DEFAULT_BUDGET.providerCallsPerDay),
    userCallsPerDay: read('AI_USER_CALLS_PER_DAY', DEFAULT_BUDGET.userCallsPerDay),
  };
  if (!policy.maxInputChars || !policy.maxOutputTokens || policy.defaultOutputTokens < 1 || policy.defaultOutputTokens > policy.maxOutputTokens) {
    throw new Error('AI budget: cần AI_MAX_INPUT_CHARS/AI_MAX_OUTPUT_TOKENS > 0 và AI_DEFAULT_OUTPUT_TOKENS trong khoảng 1..max.');
  }
  return policy;
}
