import 'reflect-metadata';
import { describe, it, expect, jest } from '@jest/globals';
import { GroqAdapter } from '../src/features/ai/adapters/groq.adapter.js';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { AiBudget, MemoryBudgetStore, DEFAULT_BUDGET } from '../src/features/ai/ai-budget.js';
import { DEFAULT_TIMEOUTS, readAiConfig, type AiConfig } from '../src/features/ai/ai.config.js';
import { createEmbeddingProvider, createFallbackProvider } from '../src/features/ai/ai.module.js';
import type { AiEvent, AiProvider, AiProviderId, AiRequest, AiToolDefinition } from '../src/features/ai/ai.types.js';

const encoder = new TextEncoder();
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const x of it) out.push(x); return out; }
function sse(events: unknown[], split = 9): Response {
  const text = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
  return new Response(new ReadableStream({
    start(c) { for (let i = 0; i < text.length; i += split) c.enqueue(encoder.encode(text.slice(i, i + split))); c.close(); },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
const signal = () => new AbortController().signal;
const TOOL: AiToolDefinition = {
  name: 'propose_calendar_draft', description: 'draft',
  parameters: { type: 'object', properties: { title: { type: 'string', maxLength: 20 } }, required: ['title'] },
};
const request = (extra: Partial<AiRequest> = {}): AiRequest => ({ requestId: 'req-1', ownerId: 'u1', instructions: 'sys', messages: [{ role: 'user', text: 'xin chào' }], ...extra });
const groq = (fetchFn: (url: string, init: RequestInit) => Promise<Response>) => new GroqAdapter({ apiKey: 'synthetic-key', model: 'synthetic-groq', baseUrl: 'https://groq.test/openai/v1' }, fetchFn);

describe('GroqAdapter', () => {
  it('streams deltas, buffers split tool arguments, validates them and reports usage', async () => {
    const fetchFn = jest.fn(async (_url: string, _init: RequestInit) => sse([
      { choices: [{ delta: { content: 'Xin ' } }] },
      { choices: [{ delta: { content: 'chào' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'propose_calendar_draft', arguments: '{"ti' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'tle":"Họp"}' } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } },
      '[DONE]',
    ]));
    const events = await collect(groq(fetchFn).stream(request({ tools: [TOOL], maxOutputTokens: 100 }), signal()));
    expect(events).toEqual([
      { type: 'delta', text: 'Xin ' }, { type: 'delta', text: 'chào' },
      { type: 'tool_call', callId: 'req-1:tool:1', name: 'propose_calendar_draft', arguments: { title: 'Họp' } },
      { type: 'complete', finishReason: 'tool_calls', usage: { inputTokens: 12, outputTokens: 5 }, model: 'synthetic-groq' },
    ]);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://groq.test/openai/v1/chat/completions');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: 'synthetic-groq', stream: true, max_completion_tokens: 100 });
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer synthetic-key');
  });

  it('rejects tools outside the allowlist and maps content_filter to SAFETY_BLOCKED', async () => {
    const badTool = groq(async () => sse([{ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'delete_all', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }, '[DONE]']));
    await expect(collect(badTool.stream(request({ tools: [TOOL] }), signal()))).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
    const filtered = groq(async () => sse([{ choices: [{ delta: {}, finish_reason: 'content_filter' }] }]));
    await expect(collect(filtered.stream(request(), signal()))).rejects.toMatchObject({ code: 'SAFETY_BLOCKED', retryable: false });
  });

  it('classifies 429 minute vs daily limits, 401 and 413 without forwarding provider text', async () => {
    const status = (code: number, body: unknown, headers: Record<string, string> = {}) => groq(async () => new Response(JSON.stringify(body), { status: code, headers }));
    await expect(collect(status(429, { error: { code: 'rate_limit_exceeded', message: 'Limit 30 RPM' } }, { 'retry-after': '7' }).stream(request(), signal())))
      .rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 7000, message: 'Provider HTTP 429.' });
    await expect(collect(status(429, { error: { code: 'rate_limit_exceeded', type: 'tokens_per_day' } }, { 'retry-after': '3600' }).stream(request(), signal())))
      .rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED', retryAfterMs: 3_600_000 });
    await expect(collect(status(401, {}).stream(request(), signal()))).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    await expect(collect(status(413, {}).stream(request(), signal()))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

class ScriptedProvider implements AiProvider {
  calls = 0;
  constructor(readonly id: AiProviderId, readonly model: string, private readonly script: () => AsyncGenerator<AiEvent>) {}
  stream(): AsyncIterable<AiEvent> { this.calls++; return this.script(); }
}
const fails = (code: ConstructorParameters<typeof AiProviderError>[0], id: AiProviderId = 'gemini', afterDelta = false) => async function* () {
  if (afterDelta) yield { type: 'delta', text: 'một phần' } as AiEvent;
  throw new AiProviderError(code, id, 'synthetic');
};
const answers = (id: AiProviderId) => async function* () {
  yield { type: 'delta', text: `từ ${id}` } as AiEvent;
  yield { type: 'complete', finishReason: 'stop', model: `${id}-model` } as AiEvent;
};
const config = { timeouts: DEFAULT_TIMEOUTS, budget: DEFAULT_BUDGET, groq: { maxInputChars: 100 } } as unknown as AiConfig;
function gateway(primary: AiProvider, fallback: AiProvider | null, budget = new AiBudget(DEFAULT_BUDGET)) {
  return new AiGateway(primary, config, new ProviderGate(), budget, fallback);
}

describe('AiGateway opt-in Groq fallback (BR-44)', () => {
  it('switches once on availability errors only with consent for groq', async () => {
    for (const code of ['RATE_LIMITED', 'QUOTA_EXHAUSTED', 'UNAVAILABLE', 'TIMEOUT'] as const) {
      const backup = new ScriptedProvider('groq', 'groq-model', answers('groq'));
      const events = await collect(gateway(new ScriptedProvider('gemini', 'g', fails(code)), backup).stream(request({ consentedProviders: ['groq'] }), signal()));
      expect(events.at(-1)).toMatchObject({ type: 'complete', model: 'groq-model' });
      expect(backup.calls).toBe(1);
    }
  });

  it('never switches without consent, without configured backup, or for safety/auth/input errors', async () => {
    const cases: [AiProvider, AiProvider | null, Partial<AiRequest>][] = [
      [new ScriptedProvider('gemini', 'g', fails('RATE_LIMITED')), new ScriptedProvider('groq', 'q', answers('groq')), {}],
      [new ScriptedProvider('gemini', 'g', fails('RATE_LIMITED')), null, { consentedProviders: ['groq'] }],
      ...(['SAFETY_BLOCKED', 'AUTH_REQUIRED', 'INVALID_INPUT', 'NOT_ELIGIBLE', 'BUDGET_EXCEEDED'] as const).map((code): [AiProvider, AiProvider, Partial<AiRequest>] =>
        [new ScriptedProvider('gemini', 'g', fails(code)), new ScriptedProvider('groq', 'q', answers('groq')), { consentedProviders: ['groq'] }]),
    ];
    for (const [primary, backup, extra] of cases) {
      await expect(collect(gateway(primary, backup).stream(request(extra), signal()))).rejects.toBeInstanceOf(AiProviderError);
      expect((backup as ScriptedProvider | null)?.calls ?? 0).toBe(0);
    }
  });

  it('does not stitch a partial stream or exceed the backup context', async () => {
    const backup = new ScriptedProvider('groq', 'q', answers('groq'));
    const partial = gateway(new ScriptedProvider('gemini', 'g', fails('UNAVAILABLE', 'gemini', true)), backup);
    await expect(collect(partial.stream(request({ consentedProviders: ['groq'] }), signal()))).rejects.toMatchObject({ partial: true });
    const big = gateway(new ScriptedProvider('gemini', 'g', fails('RATE_LIMITED')), backup);
    await expect(collect(big.stream(request({ consentedProviders: ['groq'], messages: [{ role: 'user', text: 'x'.repeat(200) }] }), signal())))
      .rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(backup.calls).toBe(0);
  });

  it('switches at most once: a failing backup surfaces its own error', async () => {
    const backup = new ScriptedProvider('groq', 'q', fails('RATE_LIMITED', 'groq'));
    await expect(collect(gateway(new ScriptedProvider('gemini', 'g', fails('UNAVAILABLE')), backup).stream(request({ consentedProviders: ['groq'] }), signal())))
      .rejects.toMatchObject({ code: 'RATE_LIMITED', provider: 'groq' });
    expect(backup.calls).toBe(1);
  });

  it('counts the backup execution against the same Lens user budget', async () => {
    const budget = new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 1 }, new MemoryBudgetStore());
    const backup = new ScriptedProvider('groq', 'q', answers('groq'));
    await collect(gateway(new ScriptedProvider('gemini', 'g', fails('UNAVAILABLE')), backup, budget).stream(request({ consentedProviders: ['groq'] }), signal()));
    // Per-provider user scope: gemini and groq each counted once.
    await expect(budget.consume('groq', 'q', 'u1')).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await expect(budget.consume('gemini', 'g', 'u1')).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
  });
});

describe('Groq configuration', () => {
  const base = { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' };
  it('is off unless explicitly enabled and fails closed without key/model', () => {
    expect(readAiConfig(base).fallbackProvider).toBeNull();
    expect(createFallbackProvider(readAiConfig(base))).toBeNull();
    expect(() => readAiConfig({ ...base, AI_FALLBACK_PROVIDER: 'groq' })).toThrow('GROQ_API_KEY');
    expect(() => readAiConfig({ ...base, AI_FALLBACK_PROVIDER: 'openai' })).toThrow('AI_FALLBACK_PROVIDER');
    expect(() => readAiConfig({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'm', AI_FALLBACK_PROVIDER: 'groq' })).toThrow();
    const enabled = readAiConfig({ ...base, AI_FALLBACK_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'llama' });
    expect(createFallbackProvider(enabled)).toBeInstanceOf(GroqAdapter);
  });
  it('AI_PROVIDER=groq keeps embeddings on Gemini (never silently changes index model)', () => {
    const cfg = readAiConfig({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'llama', GEMINI_API_KEY: 'g', GEMINI_EMBEDDING_MODEL: 'emb' });
    expect(createEmbeddingProvider(cfg)?.id).toBe('gemini');
    // The index records this label; it must be the embedding model, not the chat model.
    expect(createEmbeddingProvider(cfg)?.model).toBe('emb');
    expect(createEmbeddingProvider(readAiConfig({ GEMINI_API_KEY: 'g', GEMINI_MODEL: 'chat-model', GEMINI_EMBEDDING_MODEL: 'emb' }))?.model).toBe('emb');
    expect(createEmbeddingProvider(readAiConfig({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'llama' }))).toBeNull();
  });
});
