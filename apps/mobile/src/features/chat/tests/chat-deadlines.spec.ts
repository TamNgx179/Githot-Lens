import { chatFixture, deferred } from '../../documents/tests/fixtures';
import type { ChatStreamEvent } from '../types/chat.types';

describe('stream deadlines and consent revocation', () => {
  let fixture: ReturnType<typeof chatFixture>;
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { fixture?.close(); jest.useRealTimers(); });

  async function queued() {
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Synthetic prompt');
    return { conversation, turn, consent: fixture.consent(conversation.id, turn) };
  }

  it('interrupts after 20 seconds without new data and keeps the partial answer', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'saved partial' };
      entered.resolve();
      yield await pending.promise;
    } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejected = expect(work).rejects.toThrow('STREAM_IDLE_TIMEOUT');
    await entered.promise;
    await jest.advanceTimersByTimeAsync(20_000);
    await rejected;
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'interrupted', answer: 'saved partial' });
    pending.resolve({ type: 'complete' });
  });

  it('bounds total streaming to 90 seconds even with regular deltas', async () => {
    const entered = deferred<void>();
    fixture = chatFixture({ async *stream(_input, signal) {
      entered.resolve();
      while (!signal.aborted) {
        yield { type: 'delta', text: 'x' };
        await new Promise((resolve) => setTimeout(resolve, 10_000));
      }
    } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejected = expect(work).rejects.toThrow('TOTAL_TIMEOUT');
    await entered.promise;
    await jest.advanceTimersByTimeAsync(90_000);
    await rejected;
    const saved = (await fixture.service.read(conversation.id)).turns[0];
    expect(saved.status).toBe('interrupted');
    expect(saved.answer.length).toBeGreaterThan(1);
    await jest.advanceTimersByTimeAsync(10_000);
  });

  it('does not treat empty deltas as a first response', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: '' };
      entered.resolve();
      yield await pending.promise;
    } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejected = expect(work).rejects.toThrow('FIRST_RESPONSE_TIMEOUT');
    await entered.promise;
    await jest.advanceTimersByTimeAsync(30_000);
    await rejected;
    pending.resolve({ type: 'complete' });
  });

  it('marks already-started turns interrupted when consent is revoked', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'before revocation' };
      entered.resolve();
      yield await pending.promise;
    } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await entered.promise;
    consent.id = '';
    pending.resolve({ type: 'delta', text: 'after revocation' });
    await expect(work).rejects.toThrow('CONSENT_REQUIRED');
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'interrupted', answer: 'before revocation', errorCode: 'CONSENT_REQUIRED' });
  });
});
