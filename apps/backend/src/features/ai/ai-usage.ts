import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { AiErrorCode } from './ai-provider.error.js';
import type { AiProviderId, AiUsage } from './ai.types.js';

/**
 * Daily AI usage counters per provider/model (week 7: quota/cost measurement, AC-16 "ghi
 * model/budget"). Counts only: no owner, prompt, document or answer text is stored. Recording is
 * best effort and never fails or delays the AI call beyond one bounded write; the budget (ai-budget.ts)
 * stays the enforcing part.
 */
export interface AiUsageDelta {
  calls?: number;
  completed?: number;
  /** Calls that ended with complete but the provider sent no token counts. */
  usageMissing?: number;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  embedBatches?: number;
  embedTexts?: number;
  /** Error code of a failed call (one per call). */
  error?: AiErrorCode | 'OTHER';
}

export interface AiUsageDay {
  date: string;
  provider: string;
  model: string;
  calls: number;
  completed: number;
  usageMissing: number;
  inputTokens: number;
  outputTokens: number;
  latencyMsSum: number;
  embedBatches: number;
  embedTexts: number;
  errors: Record<string, number>;
}

export interface AiUsageStore {
  add(key: string, fields: Record<string, number>, ttlMs: number): Promise<void>;
  /** Keys matching `prefix*`; small: one key per day × provider/model. */
  read(prefix: string): Promise<Map<string, Record<string, number>>>;
  disconnect?(): void;
}

const RETENTION_MS = 35 * 86_400_000;
const PREFIX = 'lens-ai:usage:';
const SAFE = /^[A-Za-z0-9._:-]{1,80}$/;

/** UTC day: one stable boundary for API and worker regardless of the host timezone. */
export const usageDate = (now: number) => new Date(now).toISOString().slice(0, 10);

export class MemoryUsageStore implements AiUsageStore {
  readonly rows = new Map<string, Record<string, number>>();
  async add(key: string, fields: Record<string, number>): Promise<void> {
    const row = this.rows.get(key) ?? {};
    for (const [field, value] of Object.entries(fields)) row[field] = (row[field] ?? 0) + value;
    this.rows.set(key, row);
  }
  async read(prefix: string) {
    return new Map([...this.rows].filter(([key]) => key.startsWith(prefix)).map(([key, row]) => [key, { ...row }]));
  }
}

export class RedisUsageStore implements AiUsageStore {
  private connection?: Redis;
  private connecting?: Promise<void>;
  constructor(private readonly url: string) {}

  async add(key: string, fields: Record<string, number>, ttlMs: number): Promise<void> {
    const redis = await this.redis();
    const tx = redis.multi();
    for (const [field, value] of Object.entries(fields)) tx.hincrby(key, field, value);
    tx.pexpire(key, ttlMs);
    await tx.exec();
  }

  async read(prefix: string) {
    const redis = await this.redis();
    const rows = new Map<string, Record<string, number>>();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      for (const key of keys) {
        const raw = await redis.hgetall(key);
        rows.set(key, Object.fromEntries(Object.entries(raw).map(([field, value]) => [field, Number(value) || 0])));
      }
    } while (cursor !== '0' && rows.size < 1_000);
    return rows;
  }

  private async redis(): Promise<Redis> {
    if (!this.connection) {
      this.connection = new Redis(this.url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2000 });
      this.connection.on('error', () => { /* URL may carry credentials: never log. */ });
    }
    // Concurrent first writes share one connect; otherwise the others see "connecting" and are lost.
    if (this.connection.status === 'wait' || this.connection.status === 'end') {
      this.connecting ??= this.connection.connect().finally(() => { this.connecting = undefined; });
    }
    if (this.connecting) await this.connecting;
    return this.connection;
  }

  disconnect() { this.connection?.disconnect(); }
}

const count = (value: number | undefined) => (Number.isFinite(value) && (value as number) > 0 ? Math.round(value as number) : 0);

export class AiUsageMeter implements OnModuleDestroy {
  constructor(private readonly store: AiUsageStore = new MemoryUsageStore(), private readonly now: () => number = Date.now) {}

  /** Never throws: a lost counter only under-reports usage, it must not fail the user's call. */
  async record(provider: AiProviderId, model: string, delta: AiUsageDelta): Promise<void> {
    if (!SAFE.test(provider) || !SAFE.test(model)) return;
    const fields: Record<string, number> = {};
    for (const name of ['calls', 'completed', 'usageMissing', 'inputTokens', 'outputTokens', 'embedBatches', 'embedTexts'] as const) {
      const value = count(delta[name]);
      if (value) fields[name] = value;
    }
    const latency = count(delta.latencyMs);
    if (latency) fields.latencyMsSum = latency;
    if (delta.error) fields[`error:${delta.error}`] = 1;
    if (!Object.keys(fields).length) return;
    try {
      await this.store.add(`${PREFIX}${usageDate(this.now())}:${provider}:${model}`, fields, RETENTION_MS);
    } catch { /* best effort */ }
  }

  /** Completed call: tokens as reported by the provider; missing counts are flagged, never guessed. */
  recordCompletion(provider: AiProviderId, model: string, usage: AiUsage | undefined, latencyMs: number) {
    const reported = usage && (Number.isFinite(usage.inputTokens) || Number.isFinite(usage.outputTokens));
    return this.record(provider, model, {
      calls: 1, completed: 1, latencyMs, usageMissing: reported ? 0 : 1,
      inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens,
    });
  }

  /** Last `days` UTC days (including today), newest first. Throws when the store is unreachable. */
  async summary(days = 7): Promise<AiUsageDay[]> {
    const wanted = new Set(Array.from({ length: Math.max(1, Math.min(days, 35)) }, (_, i) => usageDate(this.now() - i * 86_400_000)));
    const rows = await this.store.read(PREFIX);
    const result: AiUsageDay[] = [];
    for (const [key, row] of rows) {
      const [date, provider, ...model] = key.slice(PREFIX.length).split(':');
      if (!wanted.has(date) || !provider || !model.length) continue;
      const errors = Object.fromEntries(Object.entries(row).filter(([field]) => field.startsWith('error:')).map(([field, value]) => [field.slice(6), value]));
      result.push({
        date, provider, model: model.join(':'),
        calls: row.calls ?? 0, completed: row.completed ?? 0, usageMissing: row.usageMissing ?? 0,
        inputTokens: row.inputTokens ?? 0, outputTokens: row.outputTokens ?? 0, latencyMsSum: row.latencyMsSum ?? 0,
        embedBatches: row.embedBatches ?? 0, embedTexts: row.embedTexts ?? 0, errors,
      });
    }
    return result.sort((a, b) => b.date.localeCompare(a.date) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  }

  onModuleDestroy() { this.store.disconnect?.(); }
}
