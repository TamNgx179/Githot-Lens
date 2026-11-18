import { ChatQueueRunner } from '../services/chat-queue-runner';
import { chatErrorLabel } from '../services/chat-error-copy';
import { chatFixture, deferred } from '../../documents/tests/fixtures';
import type { ChatStreamEvent } from '../types/chat.types';

const en = (english: string) => english;
const vi = (_english: string, vietnamese: string) => vietnamese;

describe('review regressions: consent lifetime vs. stream length', () => {
  let fixture: ReturnType<typeof chatFixture>;
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { fixture?.close(); jest.useRealTimers(); });

  async function queued(lifetimeMs: number) {
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Synthetic prompt');
    return { conversation, turn, consent: { ...fixture.consent(conversation.id, turn), expiresAt: Date.now() + lifetimeMs } };
  }

  it.each([61_000, 75_000, 89_000])('finishes an answer still streaming %i ms after a 60 s approval', async (elapsed) => {
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'start ' };
      // Regular deltas keep the idle timer alive while the wall clock passes the approval window.
      for (let at = 10_000; at <= elapsed; at += 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        yield { type: 'delta', text: 'x' };
      }
      await new Promise((resolve) => setTimeout(resolve, elapsed % 10_000 || 1));
      yield { type: 'delta', text: ' end' };
      yield { type: 'complete' };
    } });
    const { conversation, turn, consent } = await queued(60_000);
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await jest.advanceTimersByTimeAsync(elapsed + 1);
    const result = await work;
    expect(result.turns[0].status).toBe('complete');
    expect(result.turns[0].answer.endsWith(' end')).toBe(true);
    expect(result.turns[0].errorCode).toBeUndefined();
  });

  it('still refuses to start a send with an expired approval', async () => {
    fixture = chatFixture();
    const { conversation, turn, consent } = await queued(60_000);
    jest.setSystemTime(Date.now() + 60_000);
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('CONSENT_REQUIRED');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
  });

  it.each(['ownerId', 'prompt', 'requestId', 'conversationId'] as const)('still interrupts mid-stream when consent %s no longer matches', async (key) => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'before' };
      entered.resolve();
      yield await pending.promise;
    } });
    const { conversation, turn, consent } = await queued(60_000);
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await entered.promise;
    (consent as Record<string, unknown>)[key] = 'changed';
    pending.resolve({ type: 'delta', text: 'after' });
    await expect(work).rejects.toThrow('CONSENT_REQUIRED');
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'interrupted', answer: 'before' });
  });

  it('keeps a completed answer complete when the total deadline passes while the transport unwinds', async () => {
    const completeSeen = deferred<void>();
    const unwind = deferred<void>();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'Full answer' };
      yield { type: 'complete' };
      completeSeen.resolve();
      await unwind.promise;
    } });
    const { conversation, turn, consent } = await queued(120_000);
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await completeSeen.promise;
    await jest.advanceTimersByTimeAsync(90_001);
    unwind.resolve();
    const result = await work;
    expect(result.turns[0]).toMatchObject({ status: 'complete', answer: 'Full answer' });
  });
});

describe('review regressions: queue eligibility errors', () => {
  let fixture: ReturnType<typeof chatFixture>;
  afterEach(() => fixture.close());

  it.each([
    ['throws synchronously-rejected', async () => { throw new Error('captive portal'); }],
    ['rejects with a ChatError-like value', async () => Promise.reject(Object.assign(new Error('x'), { code: 'FEATURE_UNAVAILABLE' }))],
  ])('canSend that %s is treated as not ready and never reported', async (_label, canSend) => {
    fixture = chatFixture();
    const onResult = jest.fn();
    const runner = new ChatQueueRunner({
      service: fixture.service, isOnline: () => true, isForeground: () => true, now: () => Date.now(), canSend, onResult,
    });
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Q');
    await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
    for (let pass = 0; pass < 3; pass += 1) expect(await runner.run()).toEqual([]);
    expect(onResult).not.toHaveBeenCalled();
    const saved = (await fixture.service.read(conversation.id)).turns[0];
    expect(saved.status).toBe('queued');
    expect(saved.approval).toBeDefined();
  });

  it('sends once eligibility recovers after earlier check failures', async () => {
    fixture = chatFixture();
    let fail = true;
    const runner = new ChatQueueRunner({
      service: fixture.service, isOnline: () => true, isForeground: () => true, now: () => Date.now(),
      canSend: async () => { if (fail) throw new Error('down'); return true; },
    });
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Q');
    await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
    expect(await runner.run()).toEqual([]);
    fail = false;
    expect(await runner.run()).toEqual([{ turnId: turn.id, conversationId: conversation.id, outcome: 'sent' }]);
  });
});

describe('review regressions: error copy for HTTP mapping codes', () => {
  it.each(['FORBIDDEN', 'CHAT_REJECTED'])('explains %s in both languages without the raw code', (code) => {
    for (const t of [en, vi]) {
      const label = chatErrorLabel(code, t);
      expect(label).toBeTruthy();
      expect(label).not.toContain(code);
    }
    expect(chatErrorLabel(code, en)).not.toBe(chatErrorLabel(code, vi));
  });
});
