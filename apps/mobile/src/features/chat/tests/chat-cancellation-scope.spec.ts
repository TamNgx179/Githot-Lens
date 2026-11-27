import { ChatService } from '../services/chat-service';
import { ChatQueueRunner } from '../services/chat-queue-runner';
import { chatFixture, deferred } from '../../documents/tests/fixtures';
import type { ChatConsent, ChatStreamEvent, ChatTransport, ChatTurn } from '../types/chat.types';

/** A transport whose first event waits until the test releases it. */
function heldTransport() {
  const entered = deferred<void>();
  const release = deferred<ChatStreamEvent>();
  const transport: ChatTransport = {
    async *stream() {
      entered.resolve();
      yield await release.promise;
      yield { type: 'complete' };
    },
  };
  return { transport, entered, release };
}

describe('stream cancellation is scoped to its conversation', () => {
  let fixture: ReturnType<typeof chatFixture>;
  afterEach(() => fixture.close());

  async function queued(prompt = 'Synthetic question') {
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, prompt);
    return { conversation, turn, consent: fixture.consent(conversation.id, turn) };
  }

  it('reports the streaming conversation and clears it when the answer ends', async () => {
    const held = heldTransport();
    fixture = chatFixture(held.transport);
    const { conversation, turn, consent } = await queued();
    expect(fixture.service.activeConversationId).toBeNull();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await held.entered.promise;
    expect(fixture.service.activeConversationId).toBe(conversation.id);
    held.release.resolve({ type: 'delta', text: 'Done' });
    await work;
    expect(fixture.service.activeConversationId).toBeNull();
  });

  it('deleting a different conversation keeps the running answer', async () => {
    const held = heldTransport();
    fixture = chatFixture(held.transport);
    const streaming = await queued('Streaming question');
    const other = await fixture.service.create();
    const work = fixture.service.send(streaming.conversation.id, streaming.turn.id, streaming.consent);
    await held.entered.promise;
    await fixture.service.delete(other.id);
    held.release.resolve({ type: 'delta', text: 'Still here' });
    await expect(work).resolves.toMatchObject({ turns: [{ status: 'complete', answer: 'Still here' }] });
    expect(await fixture.store.get('owner-a', other.id)).toBeNull();
  });

  it('cancel with another conversation ID is a no-op; without an ID it stops the stream', async () => {
    const held = heldTransport();
    fixture = chatFixture(held.transport);
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejection = expect(work).rejects.toThrow('CANCELLED');
    await held.entered.promise;
    fixture.service.cancel('some-other-conversation');
    expect(fixture.service.busy).toBe(true);
    fixture.service.cancel();
    await rejection;
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('cancelled');
  });

  it('deleting the streaming conversation still stops it and drops late data', async () => {
    const held = heldTransport();
    fixture = chatFixture(held.transport);
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejection = expect(work).rejects.toThrow('CANCELLED');
    await held.entered.promise;
    await fixture.service.delete(conversation.id);
    await rejection;
    held.release.resolve({ type: 'delta', text: 'late' });
    expect(await fixture.store.get('owner-a', conversation.id)).toBeNull();
    expect(fixture.service.activeConversationId).toBeNull();
  });

  it('deleting all history stops any running answer', async () => {
    const held = heldTransport();
    fixture = chatFixture(held.transport);
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejection = expect(work).rejects.toThrow('CANCELLED');
    await held.entered.promise;
    await fixture.service.deleteAll();
    await rejection;
    expect(await fixture.service.list()).toEqual([]);
  });
});

describe('offline queue drains in the order questions were asked', () => {
  let fixture: ReturnType<typeof chatFixture>;
  afterEach(() => fixture.close());

  function setup(clock: { now: number }) {
    fixture = chatFixture();
    let id = 0;
    const sent: string[] = [];
    const service = new ChatService({
      store: fixture.store, session: fixture.identity, gate: fixture.gate, createId: () => `ordered-${++id}`, now: () => clock.now,
      transport: { async *stream(request) { sent.push(request.prompt); yield { type: 'complete' }; } },
    });
    const consent = (conversationId: string, turn: ChatTurn): ChatConsent => ({
      ...fixture.consent(conversationId, turn), expiresAt: clock.now + 120_000,
    });
    return { service, sent, consent };
  }

  it('sends the oldest question first even when a newer chat was approved earlier', async () => {
    const clock = { now: 1_000_000 };
    const { service, sent, consent } = setup(clock);
    const older = await service.create();
    const olderTurn = await service.queue(older.id, 'asked first');
    clock.now += 1_000;
    const newer = await service.create();
    const newerTurn = await service.queue(newer.id, 'asked second');
    clock.now += 1_000;
    // Approving or renaming moves conversation updatedAt; neither changes when the question was asked.
    await service.approve(newer.id, newerTurn.id, consent(newer.id, newerTurn));
    clock.now += 1_000;
    await service.approve(older.id, olderTurn.id, consent(older.id, olderTurn));
    clock.now += 1_000;
    await service.organize(older.id, { title: 'Renamed later' });
    const runner = new ChatQueueRunner({ service, isOnline: () => true, isForeground: () => true, now: () => clock.now });
    const results = await runner.run();
    expect(results.map((result) => result.outcome)).toEqual(['sent', 'sent']);
    expect(sent).toEqual(['asked first', 'asked second']);
  });

  it('skips conversations whose queued turn has no approval while keeping order for the rest', async () => {
    const clock = { now: 2_000_000 };
    const { service, sent, consent } = setup(clock);
    const first = await service.create();
    const firstTurn = await service.queue(first.id, 'first');
    clock.now += 10;
    const unapproved = await service.create();
    await service.queue(unapproved.id, 'needs consent');
    clock.now += 10;
    const third = await service.create();
    const thirdTurn = await service.queue(third.id, 'third');
    await service.approve(third.id, thirdTurn.id, consent(third.id, thirdTurn));
    await service.approve(first.id, firstTurn.id, consent(first.id, firstTurn));
    const runner = new ChatQueueRunner({ service, isOnline: () => true, isForeground: () => true, now: () => clock.now });
    await runner.run();
    expect(sent).toEqual(['first', 'third']);
    expect((await service.read(unapproved.id)).turns[0].status).toBe('queued');
  });
});
