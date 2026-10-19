export interface SseMessage {
  event?: string;
  id?: string;
  data: string;
}

/** Hard cap per message so a broken server or proxy cannot grow memory without bound. */
export const SSE_MAX_MESSAGE_CHARS = 256 * 1024;

/**
 * Minimal text/event-stream parser (WHATWG framing): a blank line ends a message, `data:` lines
 * join with \n, comments are ignored. Accepts any async byte source so it works with
 * expo/fetch ReadableStream readers and with test fixtures.
 */
export async function* parseSse(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buffer = '';
  let event: string | undefined;
  let id: string | undefined;
  let data: string[] = [];
  let size = 0;

  function* flush(): Generator<SseMessage> {
    if (data.length) yield { ...(event !== undefined ? { event } : {}), ...(id !== undefined ? { id } : {}), data: data.join('\n') };
    event = undefined;
    id = undefined;
    data = [];
    size = 0;
  }

  function* line(raw: string): Generator<SseMessage> {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (text === '') { yield* flush(); return; }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') {
      size += value.length;
      if (size > SSE_MAX_MESSAGE_CHARS) throw new Error('SSE_MESSAGE_TOO_LARGE');
      data.push(value);
    } else if (field === 'event') event = value;
    else if (field === 'id') id = value;
  }

  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      yield* line(raw);
    }
    if (buffer.length > SSE_MAX_MESSAGE_CHARS) throw new Error('SSE_MESSAGE_TOO_LARGE');
  }
  buffer += decoder.decode();
  if (buffer) yield* line(buffer);
  // A message without its terminating blank line is incomplete and is dropped, not delivered.
}

/** Adapts a WHATWG ReadableStream reader into an async iterable that cancels on abort/early exit. */
export async function* readStream(
  reader: { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> },
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  const cancel = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let finished = false;
  try {
    while (true) {
      if (signal.aborted) throw new Error('ABORTED');
      const { done, value } = await reader.read();
      if (done) { finished = true; return; }
      if (value?.byteLength) yield value;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!finished) cancel();
  }
}
