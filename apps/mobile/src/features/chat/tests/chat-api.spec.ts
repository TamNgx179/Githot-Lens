import { createChatHttpTransport, parseEnvelope, type StreamingFetch } from '../api/chat.api';
import { parseSse, readStream } from '../api/sse-parser';
import type { ChatStreamEvent, ChatTransportInput } from '../types/chat.types';

const encoder = new TextEncoder();
const input: ChatTransportInput = {
  conversationId: 'conversation-1', requestId: 'request-0001', prompt: 'Xin chào', consentId: 'consent-0001',
  disclosureVersion: 'v1', dataClass: 'demo',
};

function frame(type: string, seq: number, body: Record<string, unknown> = {}, requestId = 'request-0001') {
  return `event: ${type}\nid: ${seq}\ndata: ${JSON.stringify({ v: 1, type, requestId, seq, ...body })}\n\n`;
}

function reader(text: string, split = 5) {
  const parts: Uint8Array[] = [];
  const bytes = encoder.encode(text);
  for (let i = 0; i < bytes.length; i += split) parts.push(bytes.slice(i, i + split));
  const cancel = jest.fn(async () => undefined);
  return {
    cancel,
    getReader: () => ({ read: async () => parts.length ? { done: false, value: parts.shift() } : { done: true }, cancel }),
  };
}

function fetchReturning(status: number, payload: string | object, contentType = 'text/event-stream; charset=utf-8') {
  const body = typeof payload === 'string' ? reader(payload) : null;
  const fetch = jest.fn<ReturnType<StreamingFetch>, Parameters<StreamingFetch>>(async () => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (name: string) => name.toLowerCase() === 'content-type' ? contentType : null },
    json: async () => typeof payload === 'string' ? JSON.parse(payload) : payload,
    body,
  }));
  return { fetch, body };
}

async function collect(stream: AsyncIterable<ChatStreamEvent>) {
  const out: ChatStreamEvent[] = [];
  for await (const event of stream) out.push(event);
  return out;
}

function transport(fetch: StreamingFetch, token: string | null = 'access-token') {
  return createChatHttpTransport({ baseUrl: 'https://api.example.test', getAccessToken: async () => token, fetch });
}

describe('chat HTTP/SSE transport', () => {
  it('posts the consented prompt and maps envelope frames to stream events', async () => {
    const text = frame('accepted', 0, { provider: 'fake', model: 'fake-1' }) + frame('delta', 1, { text: 'Chào ' }) +
      frame('delta', 2, { text: 'bạn 👋' }) + frame('complete', 3, { finishReason: 'stop', citations: [], invalidCitations: 0 });
    const { fetch } = fetchReturning(200, text);
    const events = await collect(transport(fetch).stream(input, new AbortController().signal));
    expect(events).toEqual([
      { type: 'accepted', model: 'fake-1' },
      { type: 'delta', text: 'Chào ' },
      { type: 'delta', text: 'bạn 👋' },
      { type: 'complete', finishReason: 'stop', citations: [] },
    ]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/v1/chat/stream');
    expect(init.headers.Authorization).toBe('Bearer access-token');
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(init.body)).toEqual({
      requestId: 'request-0001', conversationId: 'conversation-1', prompt: 'Xin chào',
      consent: { id: 'consent-0001', disclosureVersion: 'v1', dataClass: 'demo' },
    });
  });

  it('sends the RAG selection and forwards sources and citations', async () => {
    const sources = [{ chunkId: 'v2:p1:c1', page: 1 }];
    const text = frame('accepted', 0, { provider: 'fake', model: 'm' }) +
      frame('sources', 1, { status: 'ok', documentId: 'document-1', version: 2, sources }) +
      frame('delta', 2, { text: 'Tâm [[v2:p1:c1]]' }) + frame('complete', 3, { finishReason: 'stop', citations: sources, invalidCitations: 0 });
    const { fetch } = fetchReturning(200, text);
    const history = [{ role: 'user', text: 'Question' }, { role: 'assistant', text: 'Answer' }] as const;
    const events = await collect(transport(fetch).stream({ ...input, history: [...history], providerId: 'fake',
      rag: { documentId: 'document-1', version: 2, name: 'Local only.pdf', pages: [1] } }, new AbortController().signal));
    expect(events[1]).toEqual({ type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources });
    expect(events.at(-1)).toEqual({ type: 'complete', finishReason: 'stop', citations: sources });
    expect(JSON.parse(fetch.mock.calls[0][1].body).rag).toEqual({ documentId: 'document-1', version: 2 });
    expect(JSON.parse(fetch.mock.calls[0][1].body).history).toEqual(history);
    expect(JSON.parse(fetch.mock.calls[0][1].body).consent.providerId).toBe('fake');
  });

  it('maps HTTP refusals to codes with retry hints and never retries', async () => {
    const limited = fetchReturning(429, { code: 'CHAT_RATE_LIMITED', retryAfterMs: 12_000 }, 'application/json');
    await expect(collect(transport(limited.fetch).stream(input, new AbortController().signal)))
      .rejects.toMatchObject({ code: 'CHAT_RATE_LIMITED', status: 429, retryAfterMs: 12_000 });
    expect(limited.fetch).toHaveBeenCalledTimes(1);
    const unauth = fetchReturning(401, { message: 'no' }, 'application/json');
    await expect(collect(transport(unauth.fetch).stream(input, new AbortController().signal))).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    const weird = fetchReturning(502, { code: 'lowercase<script>' }, 'application/json');
    await expect(collect(transport(weird.fetch).stream(input, new AbortController().signal))).rejects.toMatchObject({ code: 'CHAT_UNAVAILABLE' });
  });

  it('error frames become ChatError after earlier deltas are delivered', async () => {
    const text = frame('accepted', 0, { provider: 'f', model: 'm' }) + frame('delta', 1, { text: 'một phần' }) +
      frame('error', 2, { code: 'TIMEOUT', retryable: false, partial: true });
    const { fetch } = fetchReturning(200, text);
    const seen: ChatStreamEvent[] = [];
    await expect((async () => { for await (const event of transport(fetch).stream(input, new AbortController().signal)) seen.push(event); })())
      .rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(seen.map((event) => event.type)).toEqual(['accepted', 'delta']);
  });

  it.each([
    ['foreign request ID', frame('accepted', 0, { provider: 'f', model: 'm' }, 'request-other')],
    ['sequence gap', frame('accepted', 0, { provider: 'f', model: 'm' }) + frame('delta', 2, { text: 'x' })],
    ['event/type mismatch', `event: delta\ndata: ${JSON.stringify({ v: 1, type: 'complete', requestId: 'request-0001', seq: 0, finishReason: 'stop', citations: [] })}\n\n`],
    ['unknown version', `data: ${JSON.stringify({ v: 2, type: 'delta', requestId: 'request-0001', seq: 0, text: 'x' })}\n\n`],
    ['non-JSON data', 'data: {oops\n\n'],
  ])('rejects %s as INVALID_STREAM', async (_name, text) => {
    const { fetch } = fetchReturning(200, text);
    await expect(collect(transport(fetch).stream(input, new AbortController().signal))).rejects.toMatchObject({ code: 'INVALID_STREAM' });
  });

  it('rejects a 200 that is not an event stream', async () => {
    const { fetch } = fetchReturning(200, '{"ok":true}', 'application/json');
    await expect(collect(transport(fetch).stream(input, new AbortController().signal))).rejects.toMatchObject({ code: 'INVALID_STREAM' });
  });

  it('ends silently without a terminal frame so the service can mark the turn interrupted', async () => {
    const { fetch } = fetchReturning(200, frame('accepted', 0, { provider: 'f', model: 'm' }) + frame('delta', 1, { text: 'x' }) + 'data: {"half"');
    const events = await collect(transport(fetch).stream(input, new AbortController().signal));
    expect(events.map((event) => event.type)).toEqual(['accepted', 'delta']);
  });

  it('requires a token, a disclosure version and HTTPS before any request', async () => {
    const { fetch } = fetchReturning(200, '');
    await expect(collect(transport(fetch, null).stream(input, new AbortController().signal))).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    await expect(collect(transport(fetch).stream({ ...input, disclosureVersion: undefined }, new AbortController().signal))).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(fetch).not.toHaveBeenCalled();
    expect(() => createChatHttpTransport({ baseUrl: 'http://api.example.test', getAccessToken: async () => 't', fetch })).toThrow('CHAT_REQUIRES_HTTPS');
    expect(() => createChatHttpTransport({ baseUrl: 'https://api.example.test/v1', getAccessToken: async () => 't', fetch })).toThrow('INVALID_API_URL');
    expect(() => createChatHttpTransport({ baseUrl: 'http://10.0.2.2:3000', getAccessToken: async () => 't', fetch, allowInsecureHttp: true })).not.toThrow();
  });

  it('abort cancels the body reader', async () => {
    const controller = new AbortController();
    const { fetch, body } = fetchReturning(200, frame('accepted', 0, { provider: 'f', model: 'm' }) + frame('delta', 1, { text: 'x' }) + frame('delta', 2, { text: 'y' }));
    await expect((async () => {
      for await (const event of transport(fetch).stream(input, controller.signal)) if (event.type === 'delta') controller.abort();
    })()).rejects.toThrow();
    expect(body!.cancel).toHaveBeenCalled();
  });
});

describe('SSE parser', () => {
  async function* chunks(...parts: string[]) { for (const part of parts) yield encoder.encode(part); }

  it('joins data lines, keeps id/event, ignores comments and handles CRLF and split UTF-8', async () => {
    const bytes = encoder.encode('é');
    async function* split() {
      yield encoder.encode(': keep-alive\r\nevent: delta\r\nid: 7\r\ndata: a\r\ndata: ');
      yield bytes.slice(0, 1);
      yield bytes.slice(1);
      yield encoder.encode('\r\n\r\n');
    }
    const messages = [];
    for await (const message of parseSse(split())) messages.push(message);
    expect(messages).toEqual([{ event: 'delta', id: '7', data: 'a\né' }]);
  });

  it('drops an unterminated last message and caps message size', async () => {
    const messages = [];
    for await (const message of parseSse(chunks('data: one\n\ndata: two'))) messages.push(message.data);
    expect(messages).toEqual(['one']);
    await expect((async () => { for await (const _ of parseSse(chunks(`data: ${'x'.repeat(300 * 1024)}`))) { /* drain */ } })()).rejects.toThrow('SSE_MESSAGE_TOO_LARGE');
  });

  it('readStream cancels the reader on early exit', async () => {
    const source = reader('abcdefghij', 2);
    for await (const _chunk of readStream(source.getReader(), new AbortController().signal)) break;
    expect(source.cancel).toHaveBeenCalled();
  });

  it('parseEnvelope enforces requestId and sequence', () => {
    const raw = JSON.stringify({ v: 1, type: 'delta', requestId: 'r', seq: 3, text: 'x' });
    expect(parseEnvelope(raw, 'r', 3)).toMatchObject({ text: 'x' });
    expect(() => parseEnvelope(raw, 'r', 2)).toThrow('INVALID_STREAM');
    expect(() => parseEnvelope(raw, 'other', 3)).toThrow('INVALID_STREAM');
  });
});
