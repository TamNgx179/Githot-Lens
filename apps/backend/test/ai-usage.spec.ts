import { randomUUID } from 'node:crypto';
import { describe, it, expect } from '@jest/globals';
import { AiBudget, BudgetedEmbeddingProvider, DEFAULT_BUDGET } from '../src/features/ai/ai-budget.js';
import { AiUsageMeter, MemoryUsageStore, RedisUsageStore, type AiUsageStore } from '../src/features/ai/ai-usage.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import type { AiEvent, AiProvider, AiRequest } from '../src/features/ai/ai.types.js';

const signal = () => new AbortController().signal;
const request = (extra: Partial<AiRequest> = {}): AiRequest => ({ requestId: 'req-1', instructions: 'sys', messages: [{ role: 'user', text: 'xin chào' }], ...extra });
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const x of it) out.push(x); return out; }
// Recording is fire-and-forget; let the pending store writes settle.
const settle = () => new Promise((resolve) => setImmediate(resolve));
const NOW = Date.UTC(2026, 11, 7, 23, 30);
const config = readAiConfig({ AI_PROVIDER: 'fake' });

const provider = (events: AiEvent[] | Error): AiProvider => ({
  id: 'gemini', model: 'gemini-test',
  async *stream(): AsyncGenerator<AiEvent> {
    if (events instanceof Error) throw events;
    yield* events;
  },
});

describe('AiUsageMeter', () => {
  it('adds counts per UTC day and provider/model, newest first, and keeps only the asked window', async () => {
    let now = NOW;
    const meter = new AiUsageMeter(new MemoryUsageStore(), () => now);
    await meter.recordCompletion('gemini', 'm1', { inputTokens: 120, outputTokens: 30 }, 800);
    await meter.recordCompletion('gemini', 'm1', { inputTokens: 80, outputTokens: 20 }, 400);
    await meter.record('gemini', 'm1', { calls: 1, error: 'TIMEOUT', latencyMs: 30_000 });
    now = NOW + 3_600_000; // 00:30 UTC next day: new row.
    await meter.recordCompletion('codex', 'gpt-5', undefined, 1200);
    const rows = await meter.summary(7);
    expect(rows.map((r) => `${r.date}:${r.provider}`)).toEqual(['2026-12-08:codex', '2026-12-07:gemini']);
    expect(rows[1]).toMatchObject({ calls: 3, completed: 2, inputTokens: 200, outputTokens: 50, latencyMsSum: 31_200, usageMissing: 0, errors: { TIMEOUT: 1 } });
    // Codex sent no token counts: flagged, never estimated.
    expect(rows[0]).toMatchObject({ calls: 1, completed: 1, inputTokens: 0, usageMissing: 1 });
    now = NOW + 9 * 86_400_000;
    expect(await meter.summary(7)).toEqual([]);
  });

  it('never throws when the store is down and ignores unsafe key parts', async () => {
    const broken: AiUsageStore = { add: async () => { throw new Error('redis down'); }, read: async () => { throw new Error('redis down'); } };
    await expect(new AiUsageMeter(broken).recordCompletion('gemini', 'm', { inputTokens: 1 }, 1)).resolves.toBeUndefined();
    const store = new MemoryUsageStore();
    await new AiUsageMeter(store).record('gemini', 'model with spaces*', { calls: 1 });
    expect(store.rows.size).toBe(0);
    // The admin view reports "unreadable" instead of zero usage.
    await expect(new AiUsageMeter(broken).summary()).rejects.toThrow('redis down');
  });
});

describe('AiGateway usage', () => {
  it('records a completed call with provider tokens', async () => {
    const meter = new AiUsageMeter(new MemoryUsageStore(), () => NOW);
    const gateway = new AiGateway(provider([{ type: 'delta', text: 'chào' }, { type: 'complete', finishReason: 'stop', model: 'gemini-test', usage: { inputTokens: 10, outputTokens: 4 } }]),
      config, new ProviderGate(), new AiBudget(), null, meter);
    await collect(gateway.stream(request(), signal()));
    await settle();
    expect(await gateway.usageSummary()).toEqual([expect.objectContaining({ provider: 'gemini', model: 'gemini-test', calls: 1, completed: 1, inputTokens: 10, outputTokens: 4, errors: {} })]);
  });

  it('counts provider errors as calls but budget refusals as errors only', async () => {
    const meter = new AiUsageMeter(new MemoryUsageStore(), () => NOW);
    const failing = new AiGateway(provider(new AiProviderError('RATE_LIMITED', 'gemini', '429', 1000)), config, new ProviderGate(), new AiBudget(), null, meter);
    await expect(collect(failing.stream(request(), signal()))).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const ok = provider([{ type: 'complete', finishReason: 'stop', model: 'gemini-test' }]);
    const capped = new AiGateway(ok, config, new ProviderGate(), new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 1 }), null, meter);
    await collect(capped.stream(request({ ownerId: 'u1' }), signal()));
    await expect(collect(capped.stream(request({ ownerId: 'u1' }), signal()))).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await settle();
    const [row] = await meter.summary();
    expect(row).toMatchObject({ calls: 2, completed: 1, usageMissing: 1, errors: { RATE_LIMITED: 1, BUDGET_EXCEEDED: 1 } });
  });

  it('does not count a call twice when the stream breaks after complete', async () => {
    const meter = new AiUsageMeter(new MemoryUsageStore(), () => NOW);
    const gateway = new AiGateway(provider([{ type: 'complete', finishReason: 'stop', model: 'gemini-test' }, { type: 'delta', text: 'thừa' }]),
      config, new ProviderGate(), new AiBudget(), null, meter);
    await expect(collect(gateway.stream(request(), signal()))).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
    await settle();
    expect((await meter.summary())[0]).toMatchObject({ calls: 1, completed: 1, errors: { INVALID_OUTPUT: 1 } });
  });

  it('returns null usage when no meter is wired', async () => {
    expect(await new AiGateway(new FakeAiAdapter(), config, new ProviderGate()).usageSummary()).toBeNull();
  });

  it('records embedding batches and texts', async () => {
    const meter = new AiUsageMeter(new MemoryUsageStore(), () => NOW);
    const embedder = new BudgetedEmbeddingProvider(new FakeAiAdapter(), new AiBudget(), 100, undefined, meter);
    await embedder.embed(Array.from({ length: 101 }, (_, i) => `đoạn ${i}`), 'document', signal());
    await embedder.embed(['câu hỏi'], 'query', signal());
    await settle();
    expect((await meter.summary())[0]).toMatchObject({ provider: 'fake', calls: 0, embedBatches: 3, embedTexts: 102 });
  });
});

const redisUrl = process.env.CALENDAR_TEST_REDIS_URL;
(redisUrl ? describe : describe.skip)('RedisUsageStore (real Redis)', () => {
  it('increments hash fields atomically and reads them back with a TTL', async () => {
    const store = new RedisUsageStore(redisUrl!);
    const model = `m-${randomUUID()}`;
    try {
      const meter = new AiUsageMeter(store, () => NOW);
      await Promise.all(Array.from({ length: 10 }, () => meter.recordCompletion('gemini', model, { inputTokens: 5, outputTokens: 2 }, 10)));
      const row = (await meter.summary()).find((r) => r.model === model);
      expect(row).toMatchObject({ calls: 10, completed: 10, inputTokens: 50, outputTokens: 20, latencyMsSum: 100 });
    } finally {
      store.disconnect();
    }
  });
});
