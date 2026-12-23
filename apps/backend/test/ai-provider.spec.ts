import 'reflect-metadata';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { parseSse } from '../src/features/ai/stream/sse.js';
import { withTimeouts } from '../src/features/ai/stream/with-timeouts.js';
import { validateToolCall, assertToolDefinitions } from '../src/features/ai/tool-calls.js';
import { CALENDAR_DRAFT_TOOL } from '../src/features/chat/chat-tools.js';
import { GroqAdapter } from '../src/features/ai/adapters/groq.adapter.js';
import { GeminiAdapter } from '../src/features/ai/adapters/gemini.adapter.js';
import { CodexAdapter } from '../src/features/ai/adapters/codex/codex.adapter.js';
import { CodexCredentialStore } from '../src/features/ai/adapters/codex/codex-credentials.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { ProviderGate, msUntilMidnight } from '../src/features/ai/provider-gate.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { AiModule } from '../src/features/ai/ai.module.js';
import { readAiConfig, DEFAULT_TIMEOUTS } from '../src/features/ai/ai.config.js';
import type { AiEvent, AiProvider, AiRequest, AiToolDefinition } from '../src/features/ai/ai.types.js';

const encoder = new TextEncoder();
async function* bytes(...parts: string[]) { for (const p of parts) yield encoder.encode(p); }
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const x of it) out.push(x); return out; }
function sse(events: unknown[], split = 7): Response {
  const text = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
  return new Response(new ReadableStream({
    start(c) { for (let i = 0; i < text.length; i += split) c.enqueue(encoder.encode(text.slice(i, i + split))); c.close(); },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
function jwt(claims: Record<string, unknown>) {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'none' })}.${b(claims)}.sig`;
}
const signal = () => new AbortController().signal;
const TOOL: AiToolDefinition = {
  name: 'propose_calendar_draft', description: 'draft',
  parameters: { type: 'object', properties: { title: { type: 'string', maxLength: 20 }, minutes: { type: 'integer' } }, required: ['title'] },
};
const request = (extra: Partial<AiRequest> = {}): AiRequest => ({ requestId: 'req-1', instructions: 'sys', messages: [{ role: 'user', text: 'xin chào' }], ...extra });
type FetchMock = jest.Mock<(url: string, init: RequestInit) => Promise<Response>>;

describe('SSE parser', () => {
  it('handles chunk boundaries, CRLF, comments and multi-line data', async () => {
    const out = await collect(parseSse(bytes('event: a\r\nda', 'ta: 1\r\n', ': ping\r\ndata: 2\r\n\r\ndata: x\n\n', 'data: tail')));
    expect(out).toEqual([{ event: 'a', data: '1\n2' }, { event: undefined, data: 'x' }, { event: undefined, data: 'tail' }]);
  });
});

describe('withTimeouts', () => {
  const fast = { firstEventMs: 30, totalMs: 500, idleMs: 30 };
  it('first-event timeout is retryable and aborts the inner request', async () => {
    let innerSignal!: AbortSignal;
    const run = withTimeouts('fake', (s) => { innerSignal = s; return (async function* () { await new Promise((r) => setTimeout(r, 200)); yield { type: 'delta', text: 'late' } as AiEvent; })(); }, fast, signal());
    const error = await collect(run).catch((e) => e) as AiProviderError;
    expect(error).toMatchObject({ code: 'TIMEOUT', retryable: true, partial: false });
    expect(innerSignal.aborted).toBe(true);
  });
  it('idle timeout after a delta is partial and not retryable', async () => {
    const run = withTimeouts('fake', () => (async function* () { yield { type: 'delta', text: 'a' } as AiEvent; await new Promise((r) => setTimeout(r, 200)); })(), fast, signal());
    const error = await collect(run).catch((e) => e) as AiProviderError;
    expect(error).toMatchObject({ code: 'TIMEOUT', partial: true, retryable: false });
  });
  it('caller abort stops the stream', async () => {
    const controller = new AbortController();
    const run = withTimeouts('fake', () => (async function* () { await new Promise((r) => setTimeout(r, 200)); })(), DEFAULT_TIMEOUTS, controller.signal);
    setTimeout(() => controller.abort(), 10);
    await expect(collect(run)).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('tool call allowlist', () => {
  it('accepts valid calls and rejects unknown tool, extra/missing/wrong-type args', () => {
    expect(validateToolCall('fake', [TOOL], TOOL.name, '{"title":"Họp","minutes":30}')).toEqual({ title: 'Họp', minutes: 30 });
    for (const [name, args] of [['delete_all', {}], [TOOL.name, { title: 'a', extra: 1 }], [TOOL.name, { minutes: 1 }], [TOOL.name, { title: 'a', minutes: 1.5 }], [TOOL.name, 'not json'], [TOOL.name, { title: 'x'.repeat(21) }]] as const) {
      expect(() => validateToolCall('fake', [TOOL], name, args)).toThrow(AiProviderError);
    }
    expect(() => assertToolDefinitions([TOOL, TOOL])).toThrow('INVALID_TOOL_DEFINITION');
  });
});

describe('calendar draft arguments', () => {
  const check = (args: unknown) => validateToolCall('fake', [CALENDAR_DRAFT_TOOL], CALENDAR_DRAFT_TOOL.name, args);
  const base = { title: 'Họp', date: '2027-01-05' }, recurrence = { frequency: 'weekly', interval: 1, weekdays: [2] };
  it('treats null and unknown optional keys as absent and is idempotent', () => {
    const args = check(JSON.stringify({ ...base, start: null, end: null, allDay: null, destination: null, location: null, recurrence: { ...recurrence, until: null, count: null }, recurrenceNeedsReview: null, attendees: ['a'] }));
    expect(args).toEqual({ ...base, recurrence }); expect(check(args)).toEqual(args);
  });
  it('drops an unusable place or rule instead of failing the answer', () => {
    expect(check({ ...base, location: 'x'.repeat(201), recurrence: 'RRULE:FREQ=WEEKLY' })).toEqual({ ...base, recurrenceNeedsReview: true });
    expect(check({ ...base, location: 5, recurrence: { ...recurrence, weekdays: [3] } })).toEqual({ ...base, recurrenceNeedsReview: true });
  });
  it.each([[{ title: null, date: '2027-01-05' }], [{ title: 'Họp' }], [{ ...base, date: 5 }], [{ ...base, allDay: 'yes' }], [{ ...base, destination: 'other' }], [JSON.stringify({ ...base, note: 'x'.repeat(17_000) })]])(
    'still rejects bad required fields, wrong types and oversized calls %#', args => expect(() => check(args)).toThrow(AiProviderError));
});

describe('GeminiAdapter', () => {
  const settings = { apiKey: 'synthetic-key', model: 'gemini-test', embeddingModel: 'embed-test', baseUrl: 'https://gemini.example/v1beta' };
  it('streams text and validated tool calls with key in header, not URL', async () => {
    const fetchFn: FetchMock = jest.fn(async () => sse([
      { candidates: [{ content: { parts: [{ text: 'Xin ' }] } }] },
      { candidates: [{ content: { parts: [{ text: 'chào' }, { functionCall: { name: TOOL.name, args: { title: 'Họp' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } },
    ]));
    const events = await collect(new GeminiAdapter(settings, fetchFn).stream(request({ tools: [TOOL] }), signal()));
    expect(events).toEqual([
      { type: 'delta', text: 'Xin ' }, { type: 'delta', text: 'chào' },
      { type: 'tool_call', callId: 'req-1:tool:1', name: TOOL.name, arguments: { title: 'Họp' } },
      { type: 'complete', finishReason: 'tool_calls', usage: { inputTokens: 5, outputTokens: 3 }, model: 'gemini-test' },
    ]);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://gemini.example/v1beta/models/gemini-test:streamGenerateContent?alt=sse');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('synthetic-key');
    const body = JSON.parse(init.body as string);
    expect(body.systemInstruction.parts[0].text).toBe('sys');
    expect(body.tools[0].functionDeclarations[0].name).toBe(TOOL.name);
  });
  it('maps 429 RetryInfo to RATE_LIMITED and PerDay quota to QUOTA_EXHAUSTED with a Pacific reset', async () => {
    const rate = jest.fn(async () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '37s' }] } }), { status: 429 }));
    await expect(collect(new GeminiAdapter(settings, rate).stream(request(), signal()))).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 37000 });
    const day = jest.fn(async () => new Response(JSON.stringify({ error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }), { status: 429 }));
    const error = await collect(new GeminiAdapter(settings, day).stream(request(), signal())).catch((e) => e) as AiProviderError;
    expect(error.code).toBe('QUOTA_EXHAUSTED');
    expect(error.retryAfterMs).toBeGreaterThan(0);
    expect(error.retryAfterMs).toBeLessThanOrEqual(24 * 3_600_000);
  });
  it('never sends the server-only normaliser, and rejects a sixth call with its own code', async () => {
    const part = { functionCall: { name: CALENDAR_DRAFT_TOOL.name, args: { title: 'Họp', date: '2027-01-05', end: null } } };
    const ask = (count: number) => { const fetchFn: FetchMock = jest.fn(async () => sse([{ candidates: [{ content: { parts: [{ text: 'Kế hoạch' }, ...Array(count).fill(part)] } }] }]));
      return { fetchFn, run: collect(new GeminiAdapter(settings, fetchFn).stream(request({ tools: [CALENDAR_DRAFT_TOOL] }), signal())) }; };
    const five = ask(5); expect((await five.run).filter(e => e.type === 'tool_call')).toHaveLength(5);
    expect(JSON.parse(five.fetchFn.mock.calls[0][1].body as string).tools[0].functionDeclarations[0]).toEqual({ name: CALENDAR_DRAFT_TOOL.name, description: CALENDAR_DRAFT_TOOL.description, parameters: CALENDAR_DRAFT_TOOL.parameters });
    await expect(ask(6).run).rejects.toMatchObject({ code: 'TOO_MANY_TOOL_CALLS', retryable: false });
  });
  it('Groq rejects a sixth call with the same code', async () => {
    const calls = Array.from({ length: 6 }, (_, index) => ({ index, id: `c${index}`, function: { name: CALENDAR_DRAFT_TOOL.name, arguments: '{"title":"Họp","date":"2027-01-05"}' } }));
    const fetchFn: FetchMock = jest.fn(async () => sse([{ choices: [{ delta: { tool_calls: calls } }] }, '[DONE]']));
    await expect(collect(new GroqAdapter({ apiKey: 'synthetic-key', model: 'groq-test', baseUrl: 'https://groq.example' } as any, fetchFn).stream(request({ tools: [CALENDAR_DRAFT_TOOL] }), signal()))).rejects.toMatchObject({ code: 'TOO_MANY_TOOL_CALLS' });
  });
  it('safety block is not retryable', async () => {
    const fetchFn = jest.fn(async () => sse([{ promptFeedback: { blockReason: 'SAFETY' } }]));
    await expect(collect(new GeminiAdapter(settings, fetchFn).stream(request(), signal()))).rejects.toMatchObject({ code: 'SAFETY_BLOCKED', retryable: false });
  });
  it('embeds in batches with retrieval task types', async () => {
    const fetchFn: FetchMock = jest.fn(async (_url, init) => {
      const n = JSON.parse(init.body as string).requests.length;
      return new Response(JSON.stringify({ embeddings: Array.from({ length: n }, () => ({ values: [1, 0] })) }));
    });
    const vectors = await new GeminiAdapter(settings, fetchFn).embed(Array.from({ length: 101 }, (_, i) => `t${i}`), 'document', signal());
    expect(vectors).toHaveLength(101);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body as string).requests[0].taskType).toBe('RETRIEVAL_DOCUMENT');
  });
});

describe('CodexAdapter (Hermes-style ChatGPT OAuth)', () => {
  let dir: string;
  let authFile: string;
  const now = 1_800_000_000_000;
  const fresh = jwt({ exp: now / 1000 + 3600, 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' } });
  const expired = jwt({ exp: now / 1000 - 10 });
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lens-codex-')); authFile = join(dir, 'auth.json'); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
  const writeAuth = (access: string, refresh = 'rt-1') => writeFile(authFile, JSON.stringify({ OPENAI_API_KEY: null, tokens: { access_token: access, refresh_token: refresh }, last_refresh: 'x' }));
  const store = (fetchFn: FetchMock) => new CodexCredentialStore(authFile, 'https://auth.example/oauth/token', 'client-1', fetchFn, () => now);
  const adapter = (fetchFn: FetchMock) => new CodexAdapter({ model: 'gpt-test', baseUrl: 'https://codex.example' }, store(fetchFn), fetchFn);
  const completed = { type: 'response.completed', response: { usage: { input_tokens: 4, output_tokens: 2 } } };

  it('tolerates null and unknown optional arguments, and keeps streamed text when a sixth call is rejected', async () => {
    await writeAuth(fresh);
    const call = { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c', name: CALENDAR_DRAFT_TOOL.name, arguments: '{"title":"Họp","date":"2027-01-05","end":null,"color":"red"}' } };
    const run = (count: number) => adapter(jest.fn(async () => sse([{ type: 'response.output_text.delta', delta: 'Kế hoạch' }, ...Array(count).fill(call), completed]))).stream(request({ tools: [CALENDAR_DRAFT_TOOL] }), signal());
    expect((await collect(run(1)))[1]).toMatchObject({ type: 'tool_call', arguments: { title: 'Họp', date: '2027-01-05' } });
    const seen: AiEvent[] = [];
    await expect((async () => { for await (const event of run(17)) seen.push(event); })()).rejects.toMatchObject({ code: 'TOO_MANY_TOOL_CALLS' });
    expect(seen[0]).toEqual({ type: 'delta', text: 'Kế hoạch' });
  });
  it('sends Responses request with account/originator headers and parses text, tool calls and completion', async () => {
    await writeAuth(fresh);
    const fetchFn: FetchMock = jest.fn(async () => sse([
      { type: 'response.created' },
      { type: 'response.output_text.delta', delta: 'Chào ' },
      { type: 'response.output_text.delta', delta: 'bạn' },
      { type: 'response.output_item.done', item: { type: 'function_call', name: TOOL.name, arguments: '{"title":"Họp"}', call_id: 'call_1' } },
      completed,
    ]));
    const events = await collect(adapter(fetchFn).stream(request({ tools: [TOOL] }), signal()));
    expect(events.map((e) => e.type)).toEqual(['delta', 'delta', 'tool_call', 'complete']);
    expect(events[2]).toEqual({ type: 'tool_call', callId: 'call_1', name: TOOL.name, arguments: { title: 'Họp' } });
    expect(events[3]).toMatchObject({ finishReason: 'tool_calls', usage: { inputTokens: 4, outputTokens: 2 }, model: 'gpt-test' });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://codex.example/responses');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${fresh}`);
    expect(headers['ChatGPT-Account-ID']).toBe('acct-1');
    expect(headers.originator).toBe('githot-lens');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'gpt-test', instructions: 'sys', store: false, stream: true });
    expect(body.input[0]).toEqual({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'xin chào' }] });
    expect(body.max_output_tokens).toBeUndefined();
  });

  it('sends reasoning effort only when configured, and config rejects unknown levels', async () => {
    await writeAuth(fresh);
    const fetchFn: FetchMock = jest.fn(async () => sse([{ type: 'response.output_text.delta', delta: 'ok' }, completed]));
    await collect(adapter(fetchFn).stream(request(), signal()));
    expect(JSON.parse(fetchFn.mock.calls[0][1].body as string).reasoning).toBeUndefined();
    const low = new CodexAdapter({ model: 'gpt-test', baseUrl: 'https://codex.example', reasoningEffort: 'low' }, store(fetchFn), fetchFn);
    await collect(low.stream(request(), signal()));
    expect(JSON.parse(fetchFn.mock.calls[1][1].body as string).reasoning).toEqual({ effort: 'low' });
    const env = { AI_PROVIDER: 'codex', CODEX_MODEL: 'm', CODEX_AUTH_FILE: authFile };
    expect(readAiConfig({ ...env, CODEX_REASONING_EFFORT: 'low' }).codex.reasoningEffort).toBe('low');
    expect(() => readAiConfig({ ...env, CODEX_REASONING_EFFORT: 'turbo' })).toThrow('CODEX_REASONING_EFFORT');
  });

  it('refreshes an expired token, persists the rotated refresh token and calls once', async () => {
    await writeAuth(expired);
    const fetchFn: FetchMock = jest.fn(async (url) => url.startsWith('https://auth.example')
      ? new Response(JSON.stringify({ access_token: fresh, refresh_token: 'rt-2' }))
      : sse([{ type: 'response.output_text.delta', delta: 'ok' }, completed]));
    await collect(adapter(fetchFn).stream(request(), signal()));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(new URLSearchParams(fetchFn.mock.calls[0][1].body as string).get('grant_type')).toBe('refresh_token');
    const saved = JSON.parse(await readFile(authFile, 'utf8'));
    expect(saved.tokens).toMatchObject({ access_token: fresh, refresh_token: 'rt-2' });
    expect(saved.OPENAI_API_KEY).toBeNull();
  });

  it('retries exactly once after 401 with a refreshed token', async () => {
    await writeAuth(fresh);
    let codexCalls = 0;
    const fetchFn: FetchMock = jest.fn(async (url) => {
      if (url.startsWith('https://auth.example')) return new Response(JSON.stringify({ access_token: fresh }));
      return ++codexCalls === 1 ? new Response('{}', { status: 401 }) : sse([completed]);
    });
    await collect(adapter(fetchFn).stream(request(), signal()));
    expect(codexCalls).toBe(2);
  });

  it('dead refresh token -> AUTH_REQUIRED and no further replay', async () => {
    await writeAuth(expired);
    const fetchFn: FetchMock = jest.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    const a = adapter(fetchFn);
    await expect(collect(a.stream(request(), signal()))).rejects.toMatchObject({ code: 'AUTH_REQUIRED', retryable: false });
    await expect(collect(a.stream(request(), signal()))).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('plan usage limit 429 -> QUOTA_EXHAUSTED with reset; plain 429 -> RATE_LIMITED', async () => {
    await writeAuth(fresh);
    const usage = jest.fn(async () => new Response(JSON.stringify({ error: { type: 'usage_limit_reached', resets_in_seconds: 1200 } }), { status: 429 }));
    await expect(collect(adapter(usage).stream(request(), signal()))).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED', retryAfterMs: 1_200_000 });
    const rate = jest.fn(async () => new Response('{}', { status: 429, headers: { 'retry-after': '5' } }));
    await expect(collect(adapter(rate).stream(request(), signal()))).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 5000 });
  });

  it('stream failure and missing completion are errors, never a fake complete', async () => {
    await writeAuth(fresh);
    const failed = jest.fn(async () => sse([{ type: 'response.output_text.delta', delta: 'x' }, { type: 'response.failed', response: { error: { code: 'rate_limit_exceeded' } } }]));
    await expect(collect(adapter(failed).stream(request(), signal()))).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const cut = jest.fn(async () => sse([{ type: 'response.output_text.delta', delta: 'x' }]));
    await expect(collect(adapter(cut).stream(request(), signal()))).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe('ProviderGate', () => {
  it('cooldown is at least 60 s plus jitter, never shortened, and unknown quota reset pauses', () => {
    let t = 0;
    const gate = new ProviderGate(() => t, () => 1);
    gate.record(new AiProviderError('RATE_LIMITED', 'gemini', 'x', 1000), 'm');
    expect(() => gate.check('gemini', 'm')).toThrow(expect.objectContaining({ code: 'COOLDOWN', retryAfterMs: 75_000 }));
    gate.record(new AiProviderError('RATE_LIMITED', 'gemini', 'x', 0), 'm');
    t = 70_000; expect(() => gate.check('gemini', 'm')).toThrow(expect.objectContaining({ code: 'COOLDOWN' }));
    t = 75_000; expect(() => gate.check('gemini', 'm')).not.toThrow();
    gate.record(new AiProviderError('QUOTA_EXHAUSTED', 'codex', 'x'), 'g');
    t = 10 ** 12; expect(() => gate.check('codex', 'g')).toThrow(expect.objectContaining({ code: 'QUOTA_EXHAUSTED' }));
    gate.resume('codex', 'g'); expect(() => gate.check('codex', 'g')).not.toThrow();
  });
  it('computes time to Pacific midnight', () => {
    expect(msUntilMidnight('America/Los_Angeles', Date.parse('2026-10-12T06:00:00Z'))).toBe(1 * 3_600_000);
  });
});

describe('AiGateway', () => {
  const config = readAiConfig({ AI_PROVIDER: 'fake' });
  it('streams through the fake provider and blocks calls during cooldown', async () => {
    const gate = new ProviderGate();
    const gateway = new AiGateway(new FakeAiAdapter(), config, gate);
    const events = await collect(gateway.stream(request(), signal()));
    expect(events.map((e) => e.type).join('')).toMatch(/^(delta)+complete$/);
    gate.record(new AiProviderError('RATE_LIMITED', 'fake', 'x'), 'fake-1');
    await expect(collect(gateway.stream(request(), signal()))).rejects.toMatchObject({ code: 'COOLDOWN' });
  });
  it('records provider 429 in the gate and rejects events after complete', async () => {
    const gate = new ProviderGate();
    const limited: AiProvider = { id: 'gemini', model: 'm', async *stream() { throw new AiProviderError('RATE_LIMITED', 'gemini', 'x'); } };
    await expect(collect(new AiGateway(limited, config, gate).stream(request(), signal()))).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(gate.status('gemini', 'm')).toMatchObject({ blocked: true, reason: 'RATE_LIMITED' });
    const chatty: AiProvider = { id: 'fake', model: 'm', async *stream() { yield { type: 'complete', finishReason: 'stop', model: 'm' }; yield { type: 'delta', text: 'late' }; } };
    await expect(collect(new AiGateway(chatty, config, new ProviderGate()).stream(request(), signal()))).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
  });
});

describe('AI config and module', () => {
  it('fails closed on unknown provider, missing credentials or fake in production', () => {
    expect(() => readAiConfig({ AI_PROVIDER: 'openai' })).toThrow('AI_PROVIDER');
    expect(() => readAiConfig({ AI_PROVIDER: 'gemini' })).toThrow('GEMINI_API_KEY');
    expect(() => readAiConfig({ AI_PROVIDER: 'codex', CODEX_MODEL: 'm', CODEX_AUTH_FILE: 'relative/auth.json' })).toThrow('CODEX_AUTH_FILE');
    expect(() => readAiConfig({ AI_PROVIDER: 'fake', NODE_ENV: 'production' })).toThrow('production');
    expect(readAiConfig({ AI_PROVIDER: 'codex', CODEX_MODEL: 'm', CODEX_AUTH_FILE: join(tmpdir(), 'auth.json') }).provider).toBe('codex');
  });
  it('AiModule resolves the gateway for AI_PROVIDER=fake', async () => {
    const previous = process.env.AI_PROVIDER;
    process.env.AI_PROVIDER = 'fake';
    const module = await Test.createTestingModule({ imports: [AiModule] }).compile();
    try { expect(module.get(AiGateway).providerInfo).toMatchObject({ id: 'fake', blocked: false }); }
    finally { await module.close(); if (previous === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previous; }
  });
});
