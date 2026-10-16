import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useCalendar } from '../hooks/useCalendar';
import { useDeviceCalendar } from '../hooks/useDeviceCalendar';
import { useCalendarSource } from '../hooks/useCalendarSource';
import { calendarApi } from '../services/calendar-runtime';
import { deviceCalendar } from '../services/device-calendar';
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('../../auth/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: mockOwner }, manager: { authorized: (callback: any) => callback('synthetic-token') } }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('../services/calendar-runtime', () => ({ calendarApi: { events: jest.fn(), status: jest.fn(), sync: jest.fn(), operation: jest.fn(), write: jest.fn(), remove: jest.fn(), retryDelete: jest.fn() } }));
jest.mock('../services/device-calendar', () => ({ deviceError: (cause: any) => cause.message, deviceCalendar: { permission: jest.fn(), events: jest.fn(), observe: jest.fn(), calendars: jest.fn(), write: jest.fn(), remove: jest.fn() } }));
let mockFocused = true;
let mockOwner = 'owner-a';
const status = { configured: true, status: 'connected', calendarId: 'google-1', generation: 2, lastSyncedAt: '2026-10-16T10:00:00Z' };
const binding = { id: '42', identity: 'a'.repeat(64), name: 'Device', timezone: 'UTC', writable: true };
let nativeChanged: () => void, removed: jest.Mock;
beforeEach(() => {
  jest.useFakeTimers(); jest.clearAllMocks(); mockFocused = true; mockOwner = 'owner-a';
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active', writable: true });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => key === 'lens-device-calendar-owner-a' ? JSON.stringify(binding) : null);
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, items: [] });
  (calendarApi.status as jest.Mock).mockResolvedValue(status); (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: false });
  (deviceCalendar.permission as jest.Mock).mockResolvedValue(undefined);
  (deviceCalendar.events as jest.Mock).mockResolvedValue({ calendar: binding, items: [] });
  removed = jest.fn(); (deviceCalendar.observe as jest.Mock).mockImplementation(callback => { nativeChanged = callback; return { remove: removed }; });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
it('keeps background sync quiet and shows manual progress only until its own job completes', async () => {
  const job = { id: 'manual-view', state: 'running', retryAt: new Date(0).toISOString(), window: { startDate: '2026-10-12', endDate: '2026-10-19' } };
  (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: true, syncJob: job });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, syncJob: job, items: [] });
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, syncJob: job });
  const hook = await renderHook(() => useCalendar('2026-10-16')); await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  expect(hook.result.current.refreshing).toBe(false);
  await act(async () => { await hook.result.current.refresh(); }); expect(hook.result.current.refreshing).toBe(true);
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, syncJob: { ...job, state: 'done' } });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, syncJob: { ...job, state: 'done' }, items: [] });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); }); expect(hook.result.current.refreshing).toBe(false);
  await hook.unmount();
});
it('stops manual refresh feedback after thirty seconds even if background work is still running', async () => {
  const job = { id: 'slow-manual', state: 'running', retryAt: new Date(0).toISOString(), window: { startDate: '2026-10-12', endDate: '2026-10-19' } };
  (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: true, syncJob: job });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, syncJob: job, items: [] });
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, syncJob: job });
  const hook = await renderHook(() => useCalendar('2026-10-16')); await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  await act(async () => { await hook.result.current.refresh(); }); expect(hook.result.current.refreshing).toBe(true);
  await act(async () => { await jest.advanceTimersByTimeAsync(30001); });
  expect(hook.result.current.refreshing).toBe(false); expect(hook.result.current.readError).toBe('CALENDAR_SYNC_WAITING'); await hook.unmount();
});
it('keeps syncing until the matching view job finishes and bounds an unresponsive job', async () => {
  const job = { id: 'view-now', state: 'running', window: { startDate: '2026-10-12', endDate: '2026-10-19' } };
  (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: true, syncJob: job });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, syncJob: job, items: [] });
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, syncJob: job });
  const hook = await renderHook(() => useCalendar('2026-10-16')); await waitFor(() => expect(hook.result.current.syncing).toBe(true));
  await act(async () => { await jest.advanceTimersByTimeAsync(120001); });
  expect(hook.result.current.syncing).toBe(false); expect(hook.result.current.readError).toBe('CALENDAR_SYNC_WAITING'); await hook.unmount();
});
it('does not resurrect a confirmed deleted event from a stale cache response', async () => {
  const old = { id: 'delete-me', title: 'Stale event' };
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, items: [old] });
  (calendarApi.remove as jest.Mock).mockResolvedValue({ state: 'done', deletedId: old.id });
  const hook = await renderHook(() => useCalendar('2026-10-16')); await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  await act(async () => { await hook.result.current.submit({ kind: 'delete', clientRequestId: 'delete-once', confirmed: true, calendarId: 'google-1', generation: 2, eventId: old.id, etag: 'v1' }); });
  expect(hook.result.current.events).toEqual([]);
  await act(async () => { await hook.result.current.refresh(); }); expect(hook.result.current.events).toEqual([]);
  expect(calendarApi.remove).toHaveBeenCalledTimes(1); expect(calendarApi.write).not.toHaveBeenCalled(); await hook.unmount();
});
it('reports committed native deletion despite a failed readback', async () => {
  (deviceCalendar.remove as jest.Mock).mockResolvedValue({ state: 'done' });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true)); await waitFor(() => expect(hook.result.current.binding?.id).toBe('42'));
  (deviceCalendar.events as jest.Mock).mockRejectedValueOnce(new Error('DEVICE_CALENDAR_UNAVAILABLE'));
  await act(async () => { expect(await hook.result.current.remove({ kind: 'delete', clientRequestId: 'native-delete', confirmed: true, calendarId: '42', deviceIdentity: binding.identity, generation: 0, eventId: '5', etag: 'v1' })).toEqual({ saved: true }); });
  expect(deviceCalendar.remove).toHaveBeenCalledTimes(1); expect(hook.result.current.error).toBe('DEVICE_CALENDAR_UNAVAILABLE'); await hook.unmount();
});
it('ignores a late confirmed deletion after changing the Lens owner', async () => {
  let complete!: (value: any) => void;
  (calendarApi.remove as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const hook = await renderHook(() => useCalendar('2026-10-16')); await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  let submission!: Promise<any>;
  await act(async () => { submission = hook.result.current.submit({ kind: 'delete', clientRequestId: 'late-delete', confirmed: true, calendarId: 'google-1', generation: 2, eventId: 'old-private-event', etag: 'v1' }); });
  mockOwner = 'owner-b'; await hook.rerender(undefined);
  await act(async () => { complete({ state: 'done', deletedId: 'old-private-event' }); await submission; });
  expect(hook.result.current.operation).toBeNull(); expect(hook.result.current.events).toEqual([]); await hook.unmount();
});
it('merges the confirmed operation event immediately even if the cache is still empty', async () => {
  const input = { clientRequestId: 'confirmed-vietnamese', confirmed: true as const, calendarId: 'google-1', generation: 2, title: 'Họp nhóm tiếng Việt', date: '2026-10-16', start: '09:00', end: '10:00', timezone: 'UTC' };
  const event = { ...input, id: 'provider-confirmed-id', endDate: input.date, allDay: false, location: '', note: '', etag: 'confirmed-v1', editable: true };
  (calendarApi.write as jest.Mock).mockResolvedValueOnce({ clientRequestId: input.clientRequestId, state: 'pending', event: null });
  (calendarApi.operation as jest.Mock).mockResolvedValueOnce({ clientRequestId: input.clientRequestId, state: 'done', event });
  const hook = await renderHook(() => useCalendar(input.date));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  await act(async () => { await hook.result.current.submit(input); await jest.advanceTimersByTimeAsync(3000); });
  expect(hook.result.current.events).toEqual([event]);
  expect(hook.result.current.operation?.state).toBe('done');
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.events).toEqual([event]);
  expect(calendarApi.write).toHaveBeenCalledTimes(1); await hook.unmount();
});
it('does not merge a late confirmed write into another owner agenda', async () => {
  let complete: (result: any) => void = () => {};
  (calendarApi.write as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  let submission: Promise<any>;
  await act(async () => { submission = hook.result.current.submit({ clientRequestId: 'old-owner', confirmed: true, calendarId: 'google-1', generation: 2, title: 'Private title', date: '2026-10-16', start: '09:00', end: '10:00', timezone: 'UTC' }); });
  mockOwner = 'owner-b'; await hook.rerender(undefined);
  await act(async () => { complete({ clientRequestId: 'old-owner', state: 'done', event: { id: 'private-event' } }); await submission; });
  expect(hook.result.current.events).toEqual([]); expect(hook.result.current.operation).toBeNull(); await hook.unmount();
});
it('reports a committed device write even when subsequent readback fails', async () => {
  (deviceCalendar.write as jest.Mock).mockResolvedValueOnce({ id: 'saved-native' });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.binding?.id).toBe('42'));
  (deviceCalendar.events as jest.Mock).mockRejectedValueOnce(new Error('DEVICE_CALENDAR_UNAVAILABLE'));
  await act(async () => { expect(await hook.result.current.submit({ clientRequestId: 'native-once', confirmed: true, calendarId: '42', deviceIdentity: binding.identity, generation: 0, title: 'Họp nhóm', date: '2026-10-16', start: '09:00', end: '10:00', timezone: 'UTC' })).toEqual({ saved: true }); });
  expect(deviceCalendar.write).toHaveBeenCalledTimes(1); expect(hook.result.current.error).toBe('DEVICE_CALENDAR_UNAVAILABLE'); await hook.unmount();
});
it('clears a recovered automatic read warning without requesting another Google sync', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalledTimes(1));
  (calendarApi.status as jest.Mock).mockRejectedValueOnce({ code: 'CALENDAR_UNAVAILABLE' });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(hook.result.current.error).toBe('CALENDAR_UNAVAILABLE');
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(hook.result.current.error).toBeNull();
  expect(calendarApi.sync).toHaveBeenCalledTimes(1);
  await hook.unmount();
});
it('recovers an initial cache read failure on the next successful metadata read', async () => {
  (calendarApi.events as jest.Mock).mockRejectedValueOnce({ code: 'CALENDAR_UNAVAILABLE' });
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(hook.result.current.readError).toBe('CALENDAR_UNAVAILABLE'));
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
  expect(hook.result.current.error).toBeNull();
  expect(calendarApi.sync).not.toHaveBeenCalled(); await hook.unmount();
});
it('does not erase a failed confirmed write when automatic reads recover', async () => {
  (calendarApi.write as jest.Mock).mockRejectedValueOnce({ code: 'CALENDAR_UNKNOWN_RESULT' });
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  await act(async () => { await hook.result.current.submit({ clientRequestId: 'synthetic-write', confirmed: true, calendarId: 'google-1', generation: 2, title: 'Synthetic', date: '2026-10-16', start: '09:00', end: '10:00', timezone: 'UTC' }); });
  (calendarApi.status as jest.Mock).mockRejectedValueOnce({ code: 'CALENDAR_UNAVAILABLE' });
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
  expect(hook.result.current.readError).toBeNull();
  expect(hook.result.current.actionError).toBe('CALENDAR_UNKNOWN_RESULT');
  expect(hook.result.current.error).toBe('CALENDAR_UNKNOWN_RESULT');
  expect(calendarApi.write).toHaveBeenCalledTimes(1); await hook.unmount();
});
it('keeps a failed sync request visible until the view freshness changes', async () => {
  (calendarApi.sync as jest.Mock).mockRejectedValueOnce({ code: 'TRANSPORT_UNAVAILABLE' });
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(hook.result.current.readError).toBe('TRANSPORT_UNAVAILABLE'));
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
  expect(hook.result.current.readError).toBe('TRANSPORT_UNAVAILABLE');
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, lastSyncedAt: '2026-10-16T10:05:00Z' });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, lastSyncedAt: '2026-10-16T10:05:00Z', items: [] });
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
  expect(hook.result.current.error).toBeNull(); await hook.unmount();
});
it('ignores an old week recovery when the newer week has a read failure', async () => {
  let finish: (value: any) => void = () => {};
  const hook = await renderHook<ReturnType<typeof useCalendar>, { date: string }>(({ date }) => useCalendar(date), { initialProps: { date: '2026-10-16' } });
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  (calendarApi.status as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
  await hook.rerender({ date: '2027-03-01' });
  (calendarApi.status as jest.Mock).mockRejectedValueOnce({ code: 'TRANSPORT_UNAVAILABLE' });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(hook.result.current.readError).toBe('TRANSPORT_UNAVAILABLE');
  await act(async () => { finish(status); });
  expect(hook.result.current.readError).toBe('TRANSPORT_UNAVAILABLE'); await hook.unmount();
});
it('does not show a late old-owner read failure after changing accounts', async () => {
  let reject: (value: any) => void = () => {};
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalled());
  (calendarApi.status as jest.Mock).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
  mockOwner = 'owner-b'; await hook.rerender(undefined);
  await act(async () => { reject({ code: 'CALENDAR_UNAVAILABLE' }); });
  expect(hook.result.current.error).toBeNull(); await hook.unmount();
});
it('reads backend status while focused without requesting Google sync every tick', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalledTimes(1));
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
  expect(calendarApi.status).toHaveBeenCalledTimes(10); expect(calendarApi.events).toHaveBeenCalledTimes(1); expect(calendarApi.sync).toHaveBeenCalledTimes(1);
  await hook.unmount();
});
it('fetches the cache automatically when backend view freshness changes', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.events).toHaveBeenCalledTimes(1));
  (calendarApi.status as jest.Mock).mockResolvedValue({ ...status, lastSyncedAt: '2026-10-16T10:05:00Z' });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(calendarApi.events).toHaveBeenCalledTimes(2); expect(calendarApi.sync).toHaveBeenCalledTimes(1); await hook.unmount();
});
it('does not poll or request sync for an inactive source', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-16', false));
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
  expect(calendarApi.status).not.toHaveBeenCalled(); expect(calendarApi.events).not.toHaveBeenCalled(); expect(calendarApi.sync).not.toHaveBeenCalled(); await hook.unmount();
});
it('stops Google periodic reads when blurred or backgrounded', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-16'));
  await waitFor(() => expect(calendarApi.events).toHaveBeenCalled());
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background', writable: true });
  await act(async () => { await jest.advanceTimersByTimeAsync(15000); }); expect(calendarApi.status).not.toHaveBeenCalled();
  mockFocused = false; await hook.rerender(undefined);
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active', writable: true });
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); }); expect(calendarApi.status).not.toHaveBeenCalled(); await hook.unmount();
});
it('restores device binding and debounces multiple native changes into one read', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  expect(hook.result.current.binding?.id).toBe('42');
  await act(async () => { nativeChanged(); nativeChanged(); nativeChanged(); await jest.advanceTimersByTimeAsync(500); });
  expect(deviceCalendar.events).toHaveBeenCalledTimes(2); await hook.unmount(); expect(removed).toHaveBeenCalled();
});
it('clears device event data after permission is revoked without falling back to Google', async () => {
  (deviceCalendar.events as jest.Mock).mockResolvedValue({ calendar: binding, items: [{ id: 'native-event' }] });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(1));
  (deviceCalendar.events as jest.Mock).mockRejectedValue(new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED'));
  await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(500); });
  expect(hook.result.current.events).toEqual([]); expect(hook.result.current.error).toBe('DEVICE_CALENDAR_PERMISSION_REQUIRED');
  expect(calendarApi.events).not.toHaveBeenCalled(); await hook.unmount();
});
it('drops a delayed native response after changing the requested week', async () => {
  let finish: (value: any) => void = () => {};
  (deviceCalendar.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const hook = await renderHook<ReturnType<typeof useDeviceCalendar>, { date: string }>(({ date }) => useDeviceCalendar(date, true), { initialProps: { date: '2026-10-16' } });
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  await hook.rerender({ date: '2027-03-01' });
  await act(async () => { finish({ calendar: binding, items: [{ id: 'stale-event' }] }); await jest.advanceTimersByTimeAsync(500); });
  expect(hook.result.current.events).toEqual([]); await hook.unmount();
});
it('detaches a device calendar without deleting provider events', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  await act(async () => { await hook.result.current.disconnect(); });
  expect(hook.result.current.binding).toBeNull(); expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('lens-device-calendar-owner-a');
  expect(deviceCalendar.write).not.toHaveBeenCalled(); expect(removed).toHaveBeenCalled(); await hook.unmount();
});
it('does not inherit another Lens owner device binding or events', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.binding?.id).toBe('42'));
  mockOwner = 'owner-b'; await hook.rerender(undefined);
  await waitFor(() => expect(hook.result.current.restored).toBe(true));
  expect(hook.result.current.binding).toBeNull(); expect(hook.result.current.events).toEqual([]);
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith('lens-device-calendar-owner-b'); await hook.unmount();
});
it('does not attach a late observer after leaving the device source', async () => {
  let allow: () => void = () => {};
  (deviceCalendar.permission as jest.Mock).mockImplementationOnce(() => new Promise<void>(resolve => { allow = resolve; }));
  const hook = await renderHook<ReturnType<typeof useDeviceCalendar>, { enabled: boolean }>(({ enabled }) => useDeviceCalendar('2026-10-16', enabled), { initialProps: { enabled: true } });
  await waitFor(() => expect(deviceCalendar.permission).toHaveBeenCalled());
  await hook.rerender({ enabled: false }); await act(async () => { allow(); });
  expect(deviceCalendar.observe).not.toHaveBeenCalled(); expect(deviceCalendar.events).not.toHaveBeenCalled(); await hook.unmount();
});
it('saves the confirmed device event after the permission activity returns to the same source', async () => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
    listeners.add(listener); return { remove: () => listeners.delete(listener) };
  });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  (deviceCalendar.permission as jest.Mock).mockImplementation(async (write: boolean) => {
    if (!write) return;
    for (const state of ['background', 'active']) {
      Object.defineProperty(AppState, 'currentState', { configurable: true, value: state, writable: true });
      [...listeners].forEach(listener => listener(state));
    }
  });
  const input = { confirmed: true, calendarId: binding.id, deviceIdentity: binding.identity,
    clientRequestId: 'ec178889-53c2-4d51-b2e1-38a5a5556789', title: 'Lens QA', date: '2026-10-17',
    start: '09:00', end: '10:00', timezone: 'UTC', generation: 0 } as const;
  let result: unknown;
  await act(async () => { result = await hook.result.current.submit(input); });
  expect(result).toEqual({ saved: true });
  expect(deviceCalendar.write).toHaveBeenCalledTimes(1);
  expect(deviceCalendar.write).toHaveBeenCalledWith('owner-a', input);
  await hook.unmount(); subscription.mockRestore();
});

const deviceInput = { confirmed: true as const, calendarId: binding.id, deviceIdentity: binding.identity,
  clientRequestId: 'ec178889-53c2-4d51-b2e1-38a5a5556789', title: 'Họp nhóm tiếng Việt', date: '2026-10-17',
  start: '09:00', end: '10:00', timezone: 'UTC', generation: 0 };

it('uses the resumed permission preflight for a confirmed deletion too', async () => {
  const listeners = new Set<(state: any) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
    listeners.add(listener); return { remove: () => listeners.delete(listener) };
  });
  const hook = await renderHook(() => useDeviceCalendar(deviceInput.date, true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  (deviceCalendar.permission as jest.Mock).mockImplementation(async (write: boolean) => {
    if (write) for (const state of ['background', 'active']) {
      Object.defineProperty(AppState, 'currentState', { configurable: true, value: state, writable: true });
      [...listeners].forEach(listener => listener(state));
    }
  });
  const input = { kind: 'delete' as const, clientRequestId: deviceInput.clientRequestId, confirmed: true as const,
    calendarId: binding.id, deviceIdentity: binding.identity, generation: 0, eventId: '5', etag: 'fingerprint' };
  await act(async () => { expect(await hook.result.current.remove(input)).toEqual({ saved: true }); });
  expect(deviceCalendar.remove).toHaveBeenCalledTimes(1);
  expect(deviceCalendar.remove).toHaveBeenCalledWith('owner-a', input);
  expect(deviceCalendar.write).not.toHaveBeenCalled(); await hook.unmount();
});

it.each(['owner', 'source', 'away-and-back', 'focus', 'unmount'] as const)('refuses a stale confirmed write after %s changes during permission', async scenario => {
  const hook = await renderHook<ReturnType<typeof useDeviceCalendar>, { enabled: boolean }>(({ enabled }) => useDeviceCalendar(deviceInput.date, enabled), { initialProps: { enabled: true } });
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  let allow!: () => void;
  (deviceCalendar.permission as jest.Mock).mockImplementation(async (write: boolean) => {
    if (write) await new Promise<void>(resolve => { allow = resolve; });
  });
  let pending!: ReturnType<typeof hook.result.current.submit>;
  await act(async () => { pending = hook.result.current.submit(deviceInput); });
  if (scenario === 'owner') { mockOwner = 'owner-b'; await hook.rerender({ enabled: true }); }
  if (scenario === 'source' || scenario === 'away-and-back') {
    await hook.rerender({ enabled: false });
    if (scenario === 'away-and-back') await hook.rerender({ enabled: true });
  }
  if (scenario === 'focus') { mockFocused = false; await hook.rerender({ enabled: true }); }
  if (scenario === 'unmount') await hook.unmount();
  await act(async () => { allow(); expect(await pending).toEqual({ saved: false, error: 'DEVICE_CALENDAR_SOURCE_CHANGED' }); });
  expect(deviceCalendar.write).not.toHaveBeenCalled(); expect(deviceCalendar.remove).not.toHaveBeenCalled();
  if (scenario !== 'unmount') await hook.unmount();
});

it.each(['denied', 'background', 'wrong-identity'] as const)('does not write when permission preflight is %s', async scenario => {
  const hook = await renderHook(() => useDeviceCalendar(deviceInput.date, true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  (deviceCalendar.permission as jest.Mock).mockImplementation(async (write: boolean) => {
    if (!write) return;
    if (scenario === 'denied') throw new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED');
    if (scenario === 'background') Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background', writable: true });
  });
  const expected = scenario === 'denied' ? 'DEVICE_CALENDAR_PERMISSION_REQUIRED' : scenario === 'background' ? 'DEVICE_CALENDAR_APP_INACTIVE' : 'DEVICE_CALENDAR_SOURCE_CHANGED';
  await act(async () => { expect(await hook.result.current.submit({ ...deviceInput, ...(scenario === 'wrong-identity' ? { deviceIdentity: 'b'.repeat(64) } : {}) })).toEqual({ saved: false, error: expected }); });
  expect(deviceCalendar.write).not.toHaveBeenCalled(); await hook.unmount();
});

it('keeps independently confirmed identical and partially overlapping events in the agenda', async () => {
  const items: any[] = [];
  (deviceCalendar.events as jest.Mock).mockImplementation(async () => ({ calendar: binding, items: [...items] }));
  (deviceCalendar.write as jest.Mock).mockImplementationOnce(async (_owner, input) => { items.push({ ...input, id: '1', nativeId: '1' }); })
    .mockImplementationOnce(async (_owner, input) => { items.push({ ...input, id: '2', nativeId: '2' }); })
    .mockImplementationOnce(async (_owner, input) => { items.push({ ...input, id: '3', nativeId: '3' }); });
  const hook = await renderHook(() => useDeviceCalendar(deviceInput.date, true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  const requests = [deviceInput, { ...deviceInput, clientRequestId: 'bc178889-53c2-4d51-b2e1-38a5a5556789' },
    { ...deviceInput, clientRequestId: 'ac178889-53c2-4d51-b2e1-38a5a5556789', start: '09:30', end: '10:30' }];
  for (const input of requests) await act(async () => { expect(await hook.result.current.submit(input)).toEqual({ saved: true }); });
  expect(deviceCalendar.write).toHaveBeenCalledTimes(3);
  expect(hook.result.current.events.map(event => event.id)).toEqual(['1', '2', '3']);
  expect(hook.result.current.events.every(event => event.title === 'Họp nhóm tiếng Việt')).toBe(true);
  await hook.unmount();
});

it('persists source choice per Lens owner without inheriting it on owner change', async () => {
  const hook = await renderHook(() => useCalendarSource());
  await act(async () => { expect(await hook.result.current.setSource('device')).toBe(true); });
  expect(hook.result.current.source).toBe('device'); expect(SecureStore.setItemAsync).toHaveBeenCalledWith('lens-calendar-source-owner-a', 'device');
  mockOwner = 'owner-b'; await hook.rerender(undefined); expect(hook.result.current.source).toBe('google'); await hook.unmount();
});
it('does not let a delayed restore replace the newly confirmed source', async () => {
  let restore: (value: string) => void = () => {};
  (SecureStore.getItemAsync as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { restore = resolve; }));
  const hook = await renderHook(() => useCalendarSource());
  await act(async () => { await hook.result.current.setSource('device'); restore('google'); });
  expect(hook.result.current.source).toBe('device'); await hook.unmount();
});
