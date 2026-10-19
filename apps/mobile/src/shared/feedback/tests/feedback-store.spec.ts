import { FeedbackStore } from '../feedback-store';

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });
it('announces success and expires after five seconds', () => {
  const store = new FeedbackStore(), changed = jest.fn();
  store.subscribe(changed); store.show('Profile saved.');
  expect(store.getSnapshot()).toEqual({ message: 'Profile saved.', kind: 'success' });
  expect(changed).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(4999); expect(store.getSnapshot()).not.toBeNull();
  jest.advanceTimersByTime(1); expect(store.getSnapshot()).toBeNull();
  expect(changed).toHaveBeenCalledTimes(2);
});
it('keeps account feedback when the old screen disappears and a new screen subscribes', () => {
  const store = new FeedbackStore(), removeOldScreen = store.subscribe(jest.fn());
  store.show('Account deleted.'); removeOldScreen();
  const newScreen = jest.fn(); store.subscribe(newScreen);
  expect(store.getSnapshot()?.message).toBe('Account deleted.');
  jest.advanceTimersByTime(5000); expect(newScreen).toHaveBeenCalledTimes(1);
});
it('a newer message gets its own lifetime instead of being cleared by the old timer', () => {
  const store = new FeedbackStore(); store.show('First'); jest.advanceTimersByTime(4000);
  store.show('Second'); jest.advanceTimersByTime(1000);
  expect(store.getSnapshot()?.message).toBe('Second');
  jest.advanceTimersByTime(4000); expect(store.getSnapshot()).toBeNull();
});
it('allows time to read errors and supports manual dismissal', () => {
  const store = new FeedbackStore(); store.show('Check your connection.', 'error');
  jest.advanceTimersByTime(5000); expect(store.getSnapshot()?.kind).toBe('error');
  store.dismiss(); expect(store.getSnapshot()).toBeNull();
  jest.advanceTimersByTime(2000); expect(store.getSnapshot()).toBeNull();
});
it('cleans up pending timers when the app root is disposed', () => {
  const store = new FeedbackStore(), changed = jest.fn(); store.subscribe(changed);
  store.show('Saved'); store.dispose(); jest.advanceTimersByTime(10000);
  expect(changed).toHaveBeenCalledTimes(1); expect(jest.getTimerCount()).toBe(0);
});
