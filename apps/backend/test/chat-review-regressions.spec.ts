import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { ChatAdmission } from '../src/features/chat/chat-admission.js';
import { CHAT_LIMITS, type ChatEnvelope } from '../src/features/chat/chat.contract.js';
import { SSE_DRAIN_TIMEOUT_MS, writeSse, type SseResponse } from '../src/features/chat/chat-sse.js';

class FakeResponse extends EventEmitter implements SseResponse {
  destroyed = false;
  writableEnded = false;
  writes: string[] = [];
  accept = true;
  status(): unknown { return this; }
  setHeader(): unknown { return this; }
  flushHeaders(): void {}
  write(chunk: string): boolean { this.writes.push(chunk); return this.accept; }
  end(): void { this.writableEnded = true; }
  override on(event: 'close' | 'drain', listener: () => void): this { return super.on(event, listener); }
  override once(event: 'close' | 'drain', listener: () => void): this { return super.once(event, listener); }
  override off(event: 'close' | 'drain', listener: () => void): this { return super.off(event, listener); }
}

const envelope = (seq: number): ChatEnvelope => ({ type: 'delta', seq, text: 'x' } as unknown as ChatEnvelope);

describe('writeSse backpressure (review regressions)', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('returns true immediately when the socket accepts the frame', async () => {
    const res = new FakeResponse();
    await expect(writeSse(res, envelope(1))).resolves.toBe(true);
    expect(res.writes).toHaveLength(1);
  });

  it.each([['destroyed'], ['writableEnded']] as const)('returns false without writing when the response is %s', async (flag) => {
    const res = new FakeResponse();
    res[flag] = true;
    await expect(writeSse(res, envelope(1))).resolves.toBe(false);
    expect(res.writes).toHaveLength(0);
  });

  it('waits for drain, then continues', async () => {
    const res = new FakeResponse();
    res.accept = false;
    const pending = writeSse(res, envelope(1));
    res.emit('drain');
    await expect(pending).resolves.toBe(true);
  });

  it('returns false when the client closes during a wait', async () => {
    const res = new FakeResponse();
    res.accept = false;
    const pending = writeSse(res, envelope(1));
    res.destroyed = true;
    res.emit('close');
    await expect(pending).resolves.toBe(false);
  });

  it('does not accumulate listeners across many slow writes', async () => {
    const res = new FakeResponse();
    res.accept = false;
    for (let seq = 1; seq <= 50; seq += 1) {
      const pending = writeSse(res, envelope(seq));
      res.emit('drain');
      await pending;
    }
    expect(res.listenerCount('close')).toBe(0);
    expect(res.listenerCount('drain')).toBe(0);
  });

  it('removes both listeners after a close wins too', async () => {
    const res = new FakeResponse();
    res.accept = false;
    const pending = writeSse(res, envelope(1));
    res.emit('close');
    await pending;
    expect(res.listenerCount('close')).toBe(0);
    expect(res.listenerCount('drain')).toBe(0);
  });

  it('gives up on a client that stops reading and ends the response', async () => {
    jest.useFakeTimers();
    const res = new FakeResponse();
    res.accept = false;
    const pending = writeSse(res, envelope(1));
    jest.advanceTimersByTime(SSE_DRAIN_TIMEOUT_MS);
    await expect(pending).resolves.toBe(false);
    expect(res.writableEnded).toBe(true);
    expect(res.listenerCount('drain')).toBe(0);
  });

  it('honours a custom drain timeout', async () => {
    jest.useFakeTimers();
    const res = new FakeResponse();
    res.accept = false;
    const pending = writeSse(res, envelope(1), 50);
    jest.advanceTimersByTime(49);
    res.emit('drain');
    await expect(pending).resolves.toBe(true);
    expect(res.writableEnded).toBe(false);
  });
});

describe('ChatAdmission.forget (review regressions)', () => {
  it('keeps the concurrency slot of an in-flight stream', () => {
    const admission = new ChatAdmission(() => 1_000);
    const release = admission.admit('owner-a', 'req-1');
    admission.forget('owner-a');
    expect(() => admission.admit('owner-a', 'req-2')).toThrow(expect.objectContaining({ code: 'CHAT_BUSY' }) as never);
    release('closed');
    expect(() => admission.admit('owner-a', 'req-3')).not.toThrow();
  });

  it('keeps the active request record so the same request cannot run twice', () => {
    const admission = new ChatAdmission(() => 1_000);
    admission.admit('owner-a', 'req-1');
    admission.forget('owner-a');
    expect(() => admission.admit('owner-a', 'req-1')).toThrow(expect.objectContaining({ code: 'REQUEST_IN_PROGRESS' }) as never);
  });

  it('clears the rate window and finished replay records', () => {
    let now = 1_000;
    const admission = new ChatAdmission(() => now);
    for (let index = 0; index < CHAT_LIMITS.perMinute; index += 1) {
      admission.admit('owner-a', `req-${index}`)('closed');
      now += 1;
    }
    expect(() => admission.admit('owner-a', 'req-next')).toThrow(expect.objectContaining({ code: 'CHAT_RATE_LIMITED' }) as never);
    admission.forget('owner-a');
    expect(() => admission.admit('owner-a', 'req-0')).not.toThrow();
  });

  it('clears history even while a stream is active, and the old release does not go negative', () => {
    let now = 1_000;
    const admission = new ChatAdmission(() => now);
    for (let index = 0; index < CHAT_LIMITS.perMinute - 1; index += 1) { admission.admit('owner-a', `old-${index}`)('closed'); now += 1; }
    const release = admission.admit('owner-a', 'live');
    admission.forget('owner-a');
    release('closed');
    release('closed');
    for (let index = 0; index < CHAT_LIMITS.perMinute; index += 1) {
      const next = admission.admit('owner-a', `new-${index}`);
      next('closed');
      now += 1;
    }
  });

  it('does not touch other owners', () => {
    const admission = new ChatAdmission(() => 1_000);
    admission.admit('owner-b', 'req-1');
    admission.forget('owner-a');
    expect(() => admission.admit('owner-b', 'req-2')).toThrow(expect.objectContaining({ code: 'CHAT_BUSY' }) as never);
  });
});
