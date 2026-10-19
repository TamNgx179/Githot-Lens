export interface SseMessage {
  event?: string;
  data: string;
}

/** Hard cap per SSE message so a broken upstream cannot grow memory without bound. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

/**
 * Minimal text/event-stream parser (WHATWG framing: blank line ends a message,
 * `data:` lines are joined with \n, comments ignored). Works on any byte stream.
 */
export async function* parseSse(body: AsyncIterable<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buffer = '';
  let event: string | undefined;
  let data: string[] = [];
  let size = 0;
  const flush = function* (): Generator<SseMessage> {
    if (data.length) yield { event, data: data.join('\n') };
    event = undefined; data = []; size = 0;
  };
  const line = function* (raw: string): Generator<SseMessage> {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (text === '') { yield* flush(); return; }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') {
      size += value.length;
      if (size > MAX_MESSAGE_BYTES) throw new Error('SSE_MESSAGE_TOO_LARGE');
      data.push(value);
    } else if (field === 'event') event = value;
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      yield* line(raw);
    }
    if (buffer.length > MAX_MESSAGE_BYTES) throw new Error('SSE_MESSAGE_TOO_LARGE');
  }
  buffer += decoder.decode();
  if (buffer) yield* line(buffer);
  yield* flush();
}
