import { ChatQueueRunner, type ChatQueueRunnerOptions } from '../services/chat-queue-runner';
import { chatFixture, deferred } from '../../documents/tests/fixtures';
import type { ChatTransport } from '../types/chat.types';

describe('foreground offline chat queue', () => {
  let fixture: ReturnType<typeof chatFixture>;
  let online = false;
  let foreground = true;
  let now = Date.now();
  afterEach(() => fixture.close());

  function setup(transport?: ChatTransport, canSend?: ChatQueueRunnerOptions['canSend']) {
    fixture = chatFixture(transport);
    online = false;
    foreground = true;
    now = Date.now();
    const runner = new ChatQueueRunner({ service: fixture.service, isOnline: () => online, isForeground: () => foreground, now: () => now, canSend });
    return runner;
  }

  async function queuedTurn(prompt = 'Synthetic question', approve = true) {
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, prompt);
    if (approve) await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
    return { conversation, turn };
  }

  it('waits for online + foreground, then sends only approved turns', async () => {
    const runner = setup();
    const approved = await queuedTurn('approved');
    const unapproved = await queuedTurn('needs consent', false);
    expect(await runner.run()).toEqual([]);
    online = true;
    foreground = false;
    expect(await runner.run()).toEqual([]);
    foreground = true;
    expect(await runner.run()).toEqual([{ turnId: approved.turn.id, conversationId: approved.conversation.id, outcome: 'sent' }]);
    expect((await fixture.service.read(approved.conversation.id)).turns[0]).toMatchObject({ status: 'complete', answer: 'Hello' });
    expect((await fixture.service.read(approved.conversation.id)).turns[0].approval).toBeUndefined();
    expect((await fixture.service.read(unapproved.conversation.id)).turns[0].status).toBe('queued');
  });

  it('approval must match the exact turn and is cleared by cancel/revoke', async () => {
    setup();
    const { conversation, turn } = await queuedTurn('original', false);
    await expect(fixture.service.approve(conversation.id, turn.id, { ...fixture.consent(conversation.id, turn), prompt: 'edited' })).rejects.toThrow('CONSENT_REQUIRED');
    await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
    expect((await fixture.service.read(conversation.id)).turns[0].approval).toBeDefined();
    await fixture.service.revokeApproval(conversation.id, turn.id);
    expect((await fixture.service.read(conversation.id)).turns[0].approval).toBeUndefined();
    await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
    await fixture.service.cancelQueued(conversation.id, turn.id);
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'cancelled' });
    expect((await fixture.service.read(conversation.id)).turns[0].approval).toBeUndefined();
    await expect(fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn))).rejects.toThrow('TURN_NOT_PENDING');
  });

  it('expired approvals are withdrawn, not sent', async () => {
    const calls = jest.fn();
    const runner = setup({ async *stream() { calls(); yield { type: 'complete' }; } });
    const { conversation, turn } = await queuedTurn();
    online = true;
    now += 24 * 60 * 60 * 1000;
    expect(await runner.run()).toEqual([{ turnId: turn.id, conversationId: conversation.id, outcome: 'approval_expired' }]);
    expect(calls).not.toHaveBeenCalled();
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'queued' });
    expect((await fixture.service.read(conversation.id)).turns[0].approval).toBeUndefined();
  });

  it('records a failure once and never retries it', async () => {
    const calls = jest.fn();
    const runner = setup({ async *stream() { calls(); throw new Error('offline again'); } });
    const { conversation, turn } = await queuedTurn();
    online = true;
    expect(await runner.run()).toEqual([{ turnId: turn.id, conversationId: conversation.id, outcome: 'failed', code: 'STREAM_FAILED' }]);
    expect(await runner.run()).toEqual([]);
    expect(calls).toHaveBeenCalledTimes(1);
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('failed');
  });

  it('coalesces concurrent triggers and processes turns sequentially', async () => {
    const gates = [deferred<void>(), deferred<void>()];
    let active = 0;
    let maxActive = 0;
    let index = 0;
    const runner = setup({
      async *stream() {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await gates[index++].promise;
        active -= 1;
        yield { type: 'complete' };
      },
    });
    await queuedTurn('one');
    await queuedTurn('two');
    online = true;
    const first = runner.run();
    const second = runner.run();
    expect(second).toBe(first);
    await new Promise((resolve) => setTimeout(resolve, 0));
    gates[0].resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    gates[1].resolve();
    expect((await first).map((result) => result.outcome)).toEqual(['sent', 'sent']);
    expect(maxActive).toBe(1);
  });

  it('stops when the session changes or the runner is stopped', async () => {
    const runner = setup();
    await queuedTurn('one');
    await queuedTurn('two');
    online = true;
    fixture.identity.invalidate();
    expect(await runner.run()).toEqual([]);

    fixture.close();
    const stopped = setup();
    await queuedTurn();
    online = true;
    stopped.stop();
    expect(await stopped.run()).toEqual([]);
  });

  it('going offline mid-pass leaves remaining turns queued', async () => {
    const runner = setup({ async *stream() { online = false; yield { type: 'complete' }; } });
    const first = await queuedTurn('one');
    const second = await queuedTurn('two');
    online = true;
    const results = await runner.run();
    expect(results).toHaveLength(1);
    const remaining = [first, second].filter((entry) => entry.turn.id !== results[0].turnId)[0];
    expect((await fixture.service.read(remaining.conversation.id)).turns[0]).toMatchObject({ status: 'queued' });
  });

  it('keeps an approved document question local when its index is no longer ready', async () => {
    const calls = jest.fn();
    const eligibility = jest.fn(async () => false);
    const runner = setup({ async *stream() { calls(); yield { type: 'complete' }; } }, eligibility);
    const { conversation } = await queuedTurn();
    online = true;
    expect(await runner.run()).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
    expect((await fixture.service.read(conversation.id)).turns[0]).toMatchObject({ status: 'queued', approval: expect.any(Object) });
  });

  it('does not send after approval is withdrawn during an eligibility check', async () => {
    const entered = deferred<void>(), gate = deferred<boolean>();
    const calls = jest.fn();
    const runner = setup({ async *stream() { calls(); yield { type: 'complete' }; } }, async () => { entered.resolve(); return gate.promise; });
    const { conversation, turn } = await queuedTurn();
    online = true;
    const pending = runner.run();
    await entered.promise;
    await fixture.service.revokeApproval(conversation.id, turn.id);
    gate.resolve(true);
    expect(await pending).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
  });

  it.each(['offline', 'background', 'stopped'])('rechecks %s after a slow eligibility lookup', async mode => {
    const entered = deferred<void>(), gate = deferred<boolean>();
    const calls = jest.fn();
    const runner = setup({ async *stream() { calls(); yield { type: 'complete' }; } }, async () => { entered.resolve(); return gate.promise; });
    await queuedTurn(); online = true;
    const pending = runner.run(); await entered.promise;
    if (mode === 'offline') online = false;
    if (mode === 'background') foreground = false;
    if (mode === 'stopped') runner.stop();
    gate.resolve(true);
    expect(await pending).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
  });
});
