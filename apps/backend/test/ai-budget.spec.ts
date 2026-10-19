import { randomUUID } from 'node:crypto';
import { describe, it, expect } from '@jest/globals';
import { AiBudget, BudgetedEmbeddingProvider, DEFAULT_BUDGET, MemoryBudgetStore, RedisBudgetStore, readBudgetPolicy, type AiBudgetStore } from '../src/features/ai/ai-budget.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import type { AiEvent, AiProvider, AiRequest } from '../src/features/ai/ai.types.js';

const signal = () => new AbortController().signal;
const request = (extra: Partial<AiRequest> = {}): AiRequest => ({ requestId: 'req-1', instructions: 'sys', messages: [{ role: 'user', text: 'xin chào' }], ...extra });
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const x of it) out.push(x); return out; }

describe('AiBudget', () => {
  it('rejects oversized input and output requests instead of truncating', () => {
    const budget = new AiBudget({ ...DEFAULT_BUDGET, maxInputChars: 10, maxOutputTokens: 100, defaultOutputTokens: 50 });
    expect(budget.limitRequest('fake', request({ messages: [{ role: 'user', text: 'ngắn' }] }))).toBe(50);
    expect(budget.limitRequest('fake', request({ maxOutputTokens: 100, messages: [{ role: 'user', text: 'a' }] }))).toBe(100);
    expect(() => budget.limitRequest('fake', request({ messages: [{ role: 'user', text: 'quá dài cho budget' }] }))).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
    expect(() => budget.limitRequest('fake', request({ maxOutputTokens: 101, messages: [{ role: 'user', text: 'a' }] }))).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
  });

  it('counts per user before provider, refuses without consuming and resets with the window', async () => {
    let now = 0;
    const budget = new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 2, providerCallsPerDay: 3 }, new MemoryBudgetStore(() => now));
    await budget.consume('gemini', 'm', 'u1');
    await budget.consume('gemini', 'm', 'u1');
    await expect(budget.consume('gemini', 'm', 'u1')).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED', retryable: false, retryAfterMs: 86_400_000 });
    await budget.consume('gemini', 'm', 'u2');
    // Provider budget (3) is now used up for everyone, including a fresh user.
    await expect(budget.consume('gemini', 'm', 'u3')).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    now = 86_400_000;
    await expect(budget.consume('gemini', 'm', 'u1')).resolves.toBeUndefined();
  });

  it('a call refused by the provider scope gives the user reservation back', async () => {
    const store = new MemoryBudgetStore();
    const budget = new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 1, providerCallsPerDay: 1 }, store);
    await budget.consume('gemini', 'm', 'u1');
    await expect(budget.consume('gemini', 'm', 'u2')).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await expect(store.consume('user:u2:gemini', 1, 1, 1000)).resolves.toMatchObject({ allowed: true });
  });

  it('fails closed when the shared store is unavailable', async () => {
    const broken: AiBudgetStore = { consume: async () => { throw new Error('redis down'); }, release: async () => undefined };
    const budget = new AiBudget({ ...DEFAULT_BUDGET, providerCallsPerDay: 10 }, broken);
    await expect(budget.consume('gemini', 'm', undefined)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('counts every embedding batch against the provider budget', async () => {
    const budget = new AiBudget({ ...DEFAULT_BUDGET, providerCallsPerDay: 2 });
    const embedder = new BudgetedEmbeddingProvider(new FakeAiAdapter(), budget);
    await embedder.embed(Array.from({ length: 101 }, (_, i) => `đoạn ${i}`), 'document', signal());
    await expect(embedder.embed(['câu hỏi'], 'query', signal())).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
  });

  it('reads policy from env and rejects invalid values', () => {
    expect(readBudgetPolicy({ AI_USER_CALLS_PER_DAY: '40' }).userCallsPerDay).toBe(40);
    expect(() => readBudgetPolicy({ AI_USER_CALLS_PER_DAY: '-1' })).toThrow('AI_USER_CALLS_PER_DAY');
    expect(() => readBudgetPolicy({ AI_DEFAULT_OUTPUT_TOKENS: '9000' })).toThrow('AI budget');
    expect(() => readAiConfig({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm', NODE_ENV: 'production' })).toThrow('REDIS_URL');
  });
});

describe('AiGateway budget', () => {
  const config = readAiConfig({ AI_PROVIDER: 'fake' });
  it('sends the bounded output cap to the provider and stops at the user budget', async () => {
    const seen: AiRequest[] = [];
    const provider: AiProvider = {
      id: 'fake', model: 'm',
      async *stream(r): AsyncGenerator<AiEvent> { seen.push(r); yield { type: 'complete', finishReason: 'stop', model: 'm' }; },
    };
    const gateway = new AiGateway(provider, config, new ProviderGate(), new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 1 }));
    await collect(gateway.stream(request({ ownerId: 'u1' }), signal()));
    expect(seen[0].maxOutputTokens).toBe(DEFAULT_BUDGET.defaultOutputTokens);
    await expect(collect(gateway.stream(request({ ownerId: 'u1' }), signal()))).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(seen).toHaveLength(1);
  });
});

// Runs under `npm run api:test` (isolated Redis); skipped when only jest is run without Docker.
const redisUrl = process.env.CALENDAR_TEST_REDIS_URL;
(redisUrl ? describe : describe.skip)('RedisBudgetStore (real Redis)', () => {
  it('reserves atomically, refuses without consuming, releases and reports the window reset', async () => {
    const store = new RedisBudgetStore(redisUrl!);
    const key = `test:${randomUUID()}`;
    try {
      const results = await Promise.all(Array.from({ length: 10 }, () => store.consume(key, 1, 3, 60_000)));
      expect(results.filter((r) => r.allowed)).toHaveLength(3);
      const refused = await store.consume(key, 1, 3, 60_000);
      expect(refused.allowed).toBe(false);
      expect(refused.retryAfterMs).toBeGreaterThan(50_000);
      await store.release(key, 1);
      await expect(store.consume(key, 1, 3, 60_000)).resolves.toMatchObject({ allowed: true });
      await expect(store.consume(key, 2, 3, 60_000)).resolves.toMatchObject({ allowed: false });
    } finally {
      store.disconnect();
    }
  });
});
