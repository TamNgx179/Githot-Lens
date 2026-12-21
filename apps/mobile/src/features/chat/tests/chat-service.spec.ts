import { ChatService } from '../services/chat-service';
import { ChatRequestGate, validatePrompt } from '../services/chat-policy';
import { chatFixture, deferred, session } from '../../documents/tests/fixtures';
import type { ChatHistoryMessage, ChatStreamEvent } from '../types/chat.types';

describe('local chat and streaming coordinator', () => {
  let fixture: ReturnType<typeof chatFixture>;
  beforeEach(() => { fixture = chatFixture(); });
  afterEach(() => { fixture.close(); jest.useRealTimers(); });

  async function queued() {
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Synthetic question');
    return { conversation, turn, consent: fixture.consent(conversation.id, turn) };
  }

  it('persists a queued request before sending and completes one streamed answer', async () => {
    const { conversation, turn, consent } = await queued();
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
    const result = await fixture.service.send(conversation.id, turn.id, consent);
    expect(result.turns[0]).toMatchObject({ requestId: turn.requestId, answer: 'Hello', status: 'complete' });
  });

  it('binds a follow-up to the persisted user and assistant snapshot, never a cancelled or foreign turn', async () => {
    const { conversation, turn, consent } = await queued();
    await fixture.service.send(conversation.id, turn.id, consent);
    const ignored = await fixture.service.queue(conversation.id, 'Discard me');
    await fixture.service.cancelQueued(conversation.id, ignored.id);
    const next = await fixture.service.queue(conversation.id, '9h');
    const history: ChatHistoryMessage[] = [{ role: 'user', text: turn.prompt }, { role: 'assistant', text: 'Hello' }];
    expect(next).toMatchObject({ history });
    const another = await fixture.service.create();
    expect(await fixture.service.queue(another.id, 'New')).toMatchObject({ history: [] });
    await expect(fixture.service.send(conversation.id, next.id, fixture.consent(conversation.id, next))).rejects.toThrow('CONSENT_REQUIRED');
    const approved = { ...fixture.consent(conversation.id, next), history: history.map(item => ({ ...item })) };
    await fixture.service.approve(conversation.id, next.id, approved);
    approved.history[0].text = 'Tampered';
    expect((await fixture.service.read(conversation.id)).turns.at(-1)?.approval).toMatchObject({ history });
    await expect(fixture.service.send(conversation.id, next.id, approved)).rejects.toThrow('CONSENT_REQUIRED');
    const stored = (await fixture.service.read(conversation.id)).turns.at(-1)!.approval!;
    await expect(fixture.service.send(conversation.id, next.id, stored)).resolves.toMatchObject({ id: conversation.id });
  });

  it('refuses persisted queue approval after replacing the signed-in runtime even for the same owner', async () => {
    const { conversation, turn, consent } = await queued();
    await fixture.service.approve(conversation.id, turn.id, consent);
    const transport = { stream: jest.fn() };
    const fresh = new ChatService({ transport, store: fixture.store, session: fixture.identity, gate: fixture.gate, now: Date.now, createId: () => 'new' });
    const stale = (await fresh.read(conversation.id)).turns[0].approval!;
    await expect(fresh.send(conversation.id, turn.id, stale)).rejects.toThrow('CONSENT_REQUIRED');
    expect(transport.stream).not.toHaveBeenCalled();
    await fresh.recover();
    expect((await fresh.read(conversation.id)).turns[0].approval).toBeUndefined();
  });

  it('retries the last unsent question in place with a fresh request, never duplicating it', async () => {
    const first = await queued();
    await fixture.service.send(first.conversation.id, first.turn.id, first.consent);
    const unsent = await fixture.service.queue(first.conversation.id, 'Follow up');
    await fixture.service.cancelQueued(first.conversation.id, unsent.id);
    const again = await fixture.service.retry(first.conversation.id, unsent.id);
    const turns = (await fixture.service.read(first.conversation.id)).turns;
    expect(turns).toHaveLength(2);
    expect(again).toMatchObject({ id: unsent.id, prompt: 'Follow up', status: 'queued', answer: '' });
    expect(again.requestId).not.toBe(unsent.requestId);
    expect(again.errorCode).toBeUndefined();
    expect(again.history).toEqual([{ role: 'user', text: 'Synthetic question' }, { role: 'assistant', text: 'Hello' }]);
    await expect(fixture.service.send(first.conversation.id, again.id, { ...fixture.consent(first.conversation.id, again), history: again.history }))
      .resolves.toMatchObject({ turns: [expect.anything(), expect.objectContaining({ status: 'complete', answer: 'Hello' })] });
  });

  it('only retries the latest unfinished question', async () => {
    const first = await queued();
    await fixture.service.send(first.conversation.id, first.turn.id, first.consent);
    await expect(fixture.service.retry(first.conversation.id, first.turn.id)).rejects.toThrow('TURN_NOT_RETRYABLE');
    const pending = await fixture.service.queue(first.conversation.id, 'Still queued');
    await expect(fixture.service.retry(first.conversation.id, pending.id)).rejects.toThrow('TURN_NOT_RETRYABLE');
  });

  it('does not send a completed turn again', async () => {
    const { conversation, turn, consent } = await queued();
    await fixture.service.send(conversation.id, turn.id, consent);
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('TURN_NOT_PENDING');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('complete');
  });

  it('persists sidebar organization with the original turn and supports removing a project', async () => {
    const { conversation, turn } = await queued();
    await fixture.service.organize(conversation.id, { title: '  Bản nháp tuần 6  ' });
    await fixture.service.organize(conversation.id, { pinned: true });
    await fixture.service.organize(conversation.id, { project: 'Lens' });
    expect((await fixture.service.list())[0]).toMatchObject({ title: 'Bản nháp tuần 6', pinned: true, project: 'Lens' });
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ id: turn.id, status: 'queued' });
    await fixture.service.organize(conversation.id, { project: null });
    expect((await fixture.service.list())[0].project).toBeUndefined();
  });

  it('keeps a new project available with no conversations assigned and deduplicates its name', async () => {
    await fixture.service.createProject('  Lens  ');
    await fixture.service.createProject('Lens');
    expect(await fixture.service.listProjects()).toEqual(['Lens']);
    expect(await fixture.service.list()).toEqual([]);
  });

  it('prevents a second queued turn and cancels a queued question locally', async () => {
    const { conversation, turn } = await queued();
    await expect(fixture.service.queue(conversation.id, 'Second')).rejects.toThrow('PENDING_TURN');
    await fixture.service.cancelQueued(conversation.id, turn.id);
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('cancelled');
    await expect(fixture.service.queue(conversation.id, 'Second')).resolves.toBeDefined();
  });

  it.each(['ownerId', 'conversationId', 'requestId', 'prompt', 'id'] as const)('requires consent bound to the exact %s', async (key) => {
    const { conversation, turn, consent } = await queued();
    const wrong = { ...consent, [key]: key === 'id' ? '' : 'different' };
    await expect(fixture.service.send(conversation.id, turn.id, wrong)).rejects.toThrow('CONSENT_REQUIRED');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
  });

  it('rejects expired consent before transport execution', async () => {
    const { conversation, turn, consent } = await queued();
    await expect(fixture.service.send(conversation.id, turn.id, { ...consent, expiresAt: Date.now() })).rejects.toThrow('CONSENT_REQUIRED');
  });

  it('preserves a partial response when transport ends without complete', async () => {
    fixture.close();
    fixture = chatFixture({ async *stream() { yield { type: 'delta', text: 'Partial' }; } });
    const { conversation, turn, consent } = await queued();
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('STREAM_INTERRUPTED');
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ answer: 'Partial', status: 'interrupted' });
  });

  it('never retries an interrupted stream automatically', async () => {
    const calls = jest.fn();
    fixture.close();
    fixture = chatFixture({ async *stream() { calls(); yield { type: 'delta', text: 'Partial' }; throw new Error('synthetic network error'); } });
    const { conversation, turn, consent } = await queued();
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('STREAM_FAILED');
    expect(calls).toHaveBeenCalledTimes(1);
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('TURN_NOT_PENDING');
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('rejects data after a terminal event and keeps already persisted text', async () => {
    fixture.close();
    fixture = chatFixture({ async *stream() {
      yield { type: 'delta', text: 'First' };
      yield { type: 'complete' };
      yield { type: 'delta', text: 'Wrong extra data' };
    } });
    const { conversation, turn, consent } = await queued();
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('INVALID_STREAM');
    expect((await fixture.service.read(conversation.id)).turns[0].answer).toBe('First');
  });

  it('cancels a pending next() even when transport ignores AbortSignal', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture.close();
    fixture = chatFixture({ async *stream() { entered.resolve(); yield await pending.promise; } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await entered.promise;
    fixture.service.cancel();
    await expect(work).rejects.toThrow('CANCELLED');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('cancelled');
    pending.resolve({ type: 'delta', text: 'late' });
    expect((await fixture.service.read(conversation.id)).turns[0].answer).toBe('');
  });

  it('shares the installation gate across multiple service instances', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture.close();
    fixture = chatFixture({ async *stream() { entered.resolve(); yield await pending.promise; } });
    const { conversation, turn, consent } = await queued();
    const other = new ChatService({ store: fixture.store, session: fixture.identity, gate: fixture.gate, transport: { async *stream() { yield { type: 'complete' }; } }, createId: () => 'other', now: () => Date.now() });
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await entered.promise;
    await expect(other.send(conversation.id, turn.id, consent)).rejects.toThrow('CHAT_BUSY');
    fixture.service.cancel();
    await expect(work).rejects.toThrow('CANCELLED');
    pending.resolve({ type: 'complete' });
  });

  it('does not read or delete another owner history', async () => {
    const { conversation } = await queued();
    const other = new ChatService({ store: fixture.store, session: session('owner-b'), gate: new ChatRequestGate(), transport: { async *stream() { yield { type: 'complete' }; } }, createId: () => 'other', now: () => Date.now() });
    await expect(other.read(conversation.id)).rejects.toThrow('CONVERSATION_NOT_FOUND');
    await other.delete(conversation.id);
    expect(await other.list()).toEqual([]);
    expect(await fixture.service.read(conversation.id)).toBeDefined();
  });

  it('deletion during a pending response wins over late data', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture.close();
    fixture = chatFixture({ async *stream() { entered.resolve(); yield await pending.promise; } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejection = expect(work).rejects.toThrow('CANCELLED');
    await entered.promise;
    await fixture.service.delete(conversation.id);
    await rejection;
    pending.resolve({ type: 'delta', text: 'late' });
    expect(await fixture.store.get('owner-a', conversation.id)).toBeNull();
  });

  it('invalidated sessions do not persist late stream output', async () => {
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture.close();
    fixture = chatFixture({ async *stream() { entered.resolve(); yield await pending.promise; } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    await entered.promise;
    fixture.identity.invalidate();
    pending.resolve({ type: 'delta', text: 'late' });
    await expect(work).rejects.toThrow('SESSION_CHANGED');
    expect((await fixture.store.get('owner-a', conversation.id))?.turns[0].answer).toBe('');
  });

  it('recovers streaming turns as interrupted without replaying queued requests', async () => {
    const { conversation, turn } = await queued();
    const saved = await fixture.service.read(conversation.id);
    await fixture.store.replace({ ...saved, revision: saved.revision + 1, turns: [{ ...turn, status: 'streaming', answer: 'Partial' }] }, saved.revision);
    expect(await fixture.service.recover()).toBe(1);
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'interrupted', answer: 'Partial', errorCode: 'PROCESS_INTERRUPTED' });
    expect(await fixture.service.recover()).toBe(0);
  });

  it('bounds a first-response timeout and frees the installation gate', async () => {
    jest.useFakeTimers();
    const entered = deferred<void>();
    const pending = deferred<ChatStreamEvent>();
    fixture.close();
    fixture = chatFixture({ async *stream() { entered.resolve(); yield await pending.promise; } });
    const { conversation, turn, consent } = await queued();
    const work = fixture.service.send(conversation.id, turn.id, consent);
    const rejection = expect(work).rejects.toThrow('FIRST_RESPONSE_TIMEOUT');
    await entered.promise;
    await jest.advanceTimersByTimeAsync(30_000);
    await rejection;
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('failed');
    const release = fixture.gate.acquire();
    release();
    pending.resolve({ type: 'complete' });
  });

  it('ignores observer errors while retaining unsubscribe behavior', async () => {
    const observer = jest.fn(() => { throw new Error('observer'); });
    const unsubscribe = fixture.service.subscribe(observer);
    await fixture.service.create();
    expect(observer).toHaveBeenCalledTimes(1);
    unsubscribe();
    await fixture.service.create();
    expect(observer).toHaveBeenCalledTimes(1);
  });

  it('enforces prompt boundaries without dropping text', () => {
    expect(() => validatePrompt('x'.repeat(12_000))).not.toThrow();
    expect(() => validatePrompt('x'.repeat(12_001))).toThrow('PROMPT_TOO_LONG');
    expect(() => validatePrompt('   ')).toThrow('EMPTY_PROMPT');
    expect(() => validatePrompt('a\0b')).toThrow('INVALID_PROMPT');
  });
});
