import { abortableStream } from '../services/abortable-stream';
import type { ChatStreamEvent } from '../types/chat.types';

const accepted: ChatStreamEvent = { type: 'accepted', model: 'test-model' };
const delta: ChatStreamEvent = { type: 'delta', text: 'A partial answer.' };
const complete: ChatStreamEvent = { type: 'complete', finishReason: 'stop' };
const done = { done: true, value: undefined } as const;

function pendingRead() {
  let resolve!: (result: IteratorResult<ChatStreamEvent>) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<IteratorResult<ChatStreamEvent>>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function transport() {
  const next = jest.fn<Promise<IteratorResult<ChatStreamEvent>>, []>().mockResolvedValue(done);
  const close = jest.fn<Promise<IteratorResult<ChatStreamEvent>>, []>().mockResolvedValue(done);
  const events = { [Symbol.asyncIterator]: () => ({ next, return: close }) };
  return { events, next, close };
}

describe('abortableStream iterator lifecycle', () => {
  it('passes through stream events in order and releases the transport on exhaustion', async () => {
    const { events, next, close } = transport();
    next
      .mockResolvedValueOnce({ done: false, value: accepted })
      .mockResolvedValueOnce({ done: false, value: delta })
      .mockResolvedValueOnce({ done: false, value: complete });
    const controller = new AbortController();
    const remove = jest.spyOn(controller.signal, 'removeEventListener');
    const received = [];

    for await (const event of abortableStream(events, controller.signal)) {
      received.push(event);
    }

    expect(received).toEqual([accepted, delta, complete]);
    expect(next).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('closes immediately when the consumer exits without requesting the next event', async () => {
    const { events, next, close } = transport();
    next.mockResolvedValueOnce({ done: false, value: accepted });
    const controller = new AbortController();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ done: false, value: accepted });
    await expect(iterator.return!()).resolves.toEqual(done);
    controller.abort();

    expect(next).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('never calls next when the session has already cancelled', async () => {
    const { events, next, close } = transport();
    const controller = new AbortController();
    controller.abort();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toMatchObject({ code: 'CANCELLED' });

    expect(next).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('interrupts a pending read even when the transport ignores abort', async () => {
    const { events, next, close } = transport();
    const read = pendingRead();
    next.mockReturnValueOnce(read.promise);
    const controller = new AbortController();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();
    const waiting = iterator.next();
    expect(next).toHaveBeenCalledTimes(1);

    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'CANCELLED' });
    read.resolve({ done: false, value: delta });

    await expect(iterator.next()).resolves.toEqual(done);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not pull another event when cancellation happens between yields', async () => {
    const { events, next, close } = transport();
    next.mockResolvedValueOnce({ done: false, value: accepted });
    const controller = new AbortController();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ done: false, value: accepted });
    controller.abort();
    await expect(iterator.next()).rejects.toMatchObject({ code: 'CANCELLED' });

    expect(next).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the transport close promise before reporting cancellation', async () => {
    const { events, next, close } = transport();
    const read = pendingRead();
    const cleanup = pendingRead();
    next.mockReturnValueOnce(read.promise);
    close.mockReturnValueOnce(cleanup.promise);
    const controller = new AbortController();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();
    const waiting = iterator.next();

    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(close).toHaveBeenCalledTimes(1);

    cleanup.reject(new Error('late cleanup failure'));
    read.reject(new Error('late read failure'));
    await Promise.resolve();
    await expect(iterator.next()).resolves.toEqual(done);
  });

  it('keeps the original read error if iterator cleanup throws synchronously', async () => {
    const { events, next, close } = transport();
    const failure = new Error('transport failed');
    next.mockRejectedValueOnce(failure);
    close.mockImplementationOnce(() => { throw new Error('close failed'); });
    const controller = new AbortController();
    const remove = jest.spyOn(controller.signal, 'removeEventListener');
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toBe(failure);

    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    await expect(iterator.next()).resolves.toEqual(done);
  });

  it('accepts an async iterator that has no cleanup method', async () => {
    const read = pendingRead();
    const events = { [Symbol.asyncIterator]: () => ({ next: () => read.promise }) };
    const controller = new AbortController();
    const iterator = abortableStream(events, controller.signal)[Symbol.asyncIterator]();

    const waiting = iterator.next();
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'CANCELLED' });
    read.resolve(done);
  });
});
