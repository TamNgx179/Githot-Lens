import { parseSse, readStream, SSE_MAX_MESSAGE_CHARS, type SseMessage } from '../api/sse-parser';

const encoder = new TextEncoder();

async function* bytes(...parts: (string | Uint8Array)[]) {
  for (const part of parts) yield typeof part === 'string' ? encoder.encode(part) : part;
}

async function collect(chunks: AsyncIterable<Uint8Array>) {
  const messages: SseMessage[] = [];
  for await (const message of parseSse(chunks)) messages.push(message);
  return messages;
}

describe('SSE frame boundaries', () => {
  it('preserves Vietnamese text and emoji when every byte is a separate network chunk', async () => {
    const text = 'Ti\u1ebfng Vi\u1ec7t \ud83d\ude80';
    const chunks = Array.from(encoder.encode(`event: delta\r\ndata: ${text}\r\n\r\n`), byte => Uint8Array.of(byte));

    await expect(collect(bytes(...chunks))).resolves.toEqual([{ event: 'delta', data: text }]);
  });

  it('ignores keepalive and metadata-only frames without leaking metadata to the next frame', async () => {
    const input = bytes(
      ': keepalive\r\n', 'event: obsolete\r\n', 'id: stale\r\n\r\n',
      'retry: 500\n', 'unknown: ignored\n', 'data: usable\n\n',
    );

    await expect(collect(input)).resolves.toEqual([{ data: 'usable' }]);
  });

  it('preserves blank data fields and strips exactly one optional space', async () => {
    const input = bytes('id: 42\n', 'data:first\n', 'data\n', 'data:  indented\n\n');

    await expect(collect(input)).resolves.toEqual([{ id: '42', data: 'first\n\n indented' }]);
  });

  it('emits an empty event when the input includes an explicit data field', async () => {
    await expect(collect(bytes('data:\n\n\n'))).resolves.toEqual([{ data: '' }]);
  });

  it('drops a partially delivered event after yielding the preceding complete event', async () => {
    const input = bytes('data: saved\n\n', 'id: 2\n', 'event: delta\n', 'data: partial\n');

    await expect(collect(input)).resolves.toEqual([{ data: 'saved' }]);
  });
});

describe('SSE message size budget', () => {
  it('accepts the exact budget and resets it between complete messages', async () => {
    const half = 'a'.repeat(SSE_MAX_MESSAGE_CHARS / 2);
    const input = bytes(`data: ${half}\n`, `data: ${half}\n\n`, 'data: second\n\n');
    const messages = await collect(input);

    expect(messages).toHaveLength(2);
    expect(messages[0].data).toBe(`${half}\n${half}`);
    expect(messages[1].data).toBe('second');
  });

  it('rejects an oversized event assembled from individually small data lines', async () => {
    const half = 'a'.repeat(SSE_MAX_MESSAGE_CHARS / 2);
    const input = bytes(`data: ${half}\n`, `data: ${half}\n`, 'data: x\n\n');

    await expect(collect(input)).rejects.toThrow('SSE_MESSAGE_TOO_LARGE');
  });

  it('bounds unfinished lines before the next newline arrives', async () => {
    const half = 'a'.repeat(SSE_MAX_MESSAGE_CHARS / 2);
    const input = bytes('data:', half, half);

    await expect(collect(input)).rejects.toThrow('SSE_MESSAGE_TOO_LARGE');
  });

  it('delivers preceding frames even if a later message exceeds the cap', async () => {
    const input = bytes('data: delivered\n\n', `data:${'x'.repeat(SSE_MAX_MESSAGE_CHARS + 1)}\n\n`);
    const parser = parseSse(input);

    await expect(parser.next()).resolves.toEqual({ done: false, value: { data: 'delivered' } });
    await expect(parser.next()).rejects.toThrow('SSE_MESSAGE_TOO_LARGE');
  });
});

describe('SSE reader cleanup', () => {
  it('skips empty chunks and does not cancel a reader after a clean EOF', async () => {
    const controller = new AbortController();
    const chunk = encoder.encode('data: ok\n\n');
    const reader = {
      read: jest.fn().mockResolvedValueOnce({ done: false, value: Uint8Array.of() })
        .mockResolvedValueOnce({ done: false, value: chunk }).mockResolvedValueOnce({ done: true }),
      cancel: jest.fn().mockResolvedValue(undefined),
    };

    await expect(collect(readStream(reader, controller.signal))).resolves.toEqual([{ data: 'ok' }]);
    controller.abort('after EOF');
    expect(reader.read).toHaveBeenCalledTimes(3);
    expect(reader.cancel).not.toHaveBeenCalled();
  });

  it('cancels without reading when the caller has already aborted', async () => {
    const controller = new AbortController();
    controller.abort('session ended');
    const reader = { read: jest.fn(), cancel: jest.fn().mockResolvedValue(undefined) };

    await expect(readStream(reader, controller.signal).next()).rejects.toThrow('ABORTED');
    expect(reader.read).not.toHaveBeenCalled();
    expect(reader.cancel).toHaveBeenCalledWith('session ended');
  });

  it('preserves the read failure when cancelling the underlying reader also fails', async () => {
    const failure = new Error('reader disconnected');
    const controller = new AbortController();
    const reader = {
      read: jest.fn().mockRejectedValue(failure),
      cancel: jest.fn().mockRejectedValue(new Error('reader is already closed')),
    };

    await expect(readStream(reader, controller.signal).next()).rejects.toBe(failure);
    controller.abort();
    expect(reader.cancel).toHaveBeenCalledTimes(1);
  });

  it('propagates abort to a reader waiting for bytes', async () => {
    const controller = new AbortController();
    let finish!: (result: { done: boolean }) => void;
    const waiting = new Promise<{ done: boolean }>(resolve => { finish = resolve; });
    const reader = {
      read: jest.fn(() => waiting),
      cancel: jest.fn(async () => { finish({ done: true }); }),
    };
    const next = readStream(reader, controller.signal).next();

    controller.abort('screen closed');
    await expect(next).resolves.toEqual({ done: true, value: undefined });
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.cancel).toHaveBeenCalledWith('screen closed');
  });
});
