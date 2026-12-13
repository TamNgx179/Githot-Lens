import { batchRecovery, operationRecovery } from '../model/calendar-recovery';
import type { CreateBatch } from '../model/device-create-batch';

it.each(['pending', 'running', 'waiting', 'unknown', 'future-state'])('keeps %s uncertain and checkable, never treated as failed', state => {
  expect(operationRecovery({ state, error: null, retryAt: null })).toEqual({ state: 'waiting', action: 'check', retryAt: null });
});
it.each(['failed', 'cancelled', 'done'])('offers no ineffective retry for terminal %s even with stale permission error', state => {
  expect(operationRecovery({ state, error: 'CALENDAR_PERMISSION_REQUIRED', retryAt: null }).action).toBeNull();
});
it('separates permission recovery from service backoff without inventing a retry deadline', () => {
  expect(operationRecovery({ state: 'paused', error: 'RECONNECT_REQUIRED', retryAt: null })).toMatchObject({ state: 'permission', action: 'reconnect' });
  expect(operationRecovery({ state: 'paused', error: 'QUOTA', retryAt: 'invalid' })).toMatchObject({ state: 'paused', action: 'check', retryAt: null });
  expect(operationRecovery({ state: 'waiting', error: null, retryAt: '2030-01-01T00:00:00Z' }).retryAt).toBe(Date.parse('2030-01-01T00:00:00Z'));
});
it('counts saved copies independently from reminder uncertainty and distinguishes safe continuation', () => {
  const batch = (states: string[]) => ({ children: states.map(state => ({ state, reminderUnconfirmed: true })) }) as CreateBatch;
  expect(batchRecovery(batch(['done', 'unknown']))).toEqual({ total: 2, saved: 1, action: 'check' });
  expect(batchRecovery(batch(['done', 'sending']))).toMatchObject({ action: 'check' });
  expect(batchRecovery(batch(['done', 'unknown', 'failed', 'pending']))).toEqual({ total: 4, saved: 1, action: 'continue' });
  expect(batchRecovery(batch(['done']))).toEqual({ total: 1, saved: 1, action: null });
});
it('does not expose a continuation for absent or empty results', () => {
  expect(batchRecovery(null)).toEqual({ total: 0, saved: 0, action: null });
  expect(batchRecovery({ children: [] } as unknown as CreateBatch).action).toBeNull();
});
