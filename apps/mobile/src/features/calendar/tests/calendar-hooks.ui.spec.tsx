import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useCalendar } from '../hooks/useCalendar';
import { useDeviceCalendar } from '../hooks/useDeviceCalendar';
import { useCalendarSource } from '../hooks/useCalendarSource';
import { calendarApi } from '../services/calendar-runtime';
import { deviceCalendar } from '../services/device-calendar';
import { authorizeCalendar } from '../services/calendar-api';
import { calendarRange } from '../model/calendar-model';
import { setAppTimezonePreference } from '../../../shared/preferences/timezone';
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ effectiveTimezone: mockZone }) }));
let mockZone = 'UTC';
beforeEach(() => { mockZone = 'UTC'; setAppTimezonePreference('UTC'); });
afterEach(() => setAppTimezonePreference('system'));
jest.mock('../services/calendar-api', () => ({ ...jest.requireActual('../services/calendar-api'), authorizeCalendar: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('../../auth/context/AuthProvider', () => ({ useAuth: () => ({ user: { id: mockOwner }, manager: { authorized: (callback: any) => callback('synthetic-token') } }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('../services/calendar-runtime', () => ({ calendarApi: { events: jest.fn(), status: jest.fn(), sync: jest.fn(), operation: jest.fn(), write: jest.fn(), remove: jest.fn(), retryDelete: jest.fn(), colors: jest.fn(), start: jest.fn(), exchange: jest.fn(), calendars: jest.fn(), select: jest.fn(), disconnect: jest.fn() } }));
jest.mock('../services/device-calendar', () => ({ deviceError: (cause: any) => cause.message, deviceCalendar: { permission: jest.fn(), events: jest.fn(), observe: jest.fn(), calendars: jest.fn(), write: jest.fn(), remove: jest.fn(), colors: jest.fn(), inspect: jest.fn(), preflightCreate: jest.fn(), createStatus: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++mockBatchSerial).padStart(12, '0')}` }));
let mockBatchSerial = 0;
let mockFocused = true;
let mockOwner = 'owner-a';
const status = { configured: true, status: 'connected', calendarId: 'google-1', generation: 2, lastSyncedAt: '2026-10-16T10:00:00Z' };
const binding = { id: '42', identity: 'a'.repeat(64), name: 'Device', timezone: 'UTC', writable: true, localOnly: false };
it('Part2 hides discovery from the old owner until a new snapshot is accepted', async () => {
  (calendarApi.events as jest.Mock).mockResolvedValueOnce({ ...status, items: [{ id: 'owner-a-event' }] });
  const hook = await renderHook(() => useCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.discoveryEvents).toEqual([{ id: 'owner-a-event' }]));
  let finish!: (value: any) => void;
  (calendarApi.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mockOwner = 'owner-b'; await hook.rerender(undefined);
  expect(hook.result.current.discoveryReady).toBe(false); expect(hook.result.current.discoveryEvents).toEqual([]);
  await act(async () => finish({ ...status, items: [{ id: 'owner-b-event' }] }));
  expect(hook.result.current.discoveryEvents).toEqual([{ id: 'owner-b-event' }]); await hook.unmount();
});
it('Part2 hides old native discovery while a newer week is loading', async () => {
  (deviceCalendar.events as jest.Mock).mockResolvedValueOnce({ calendar: binding, items: [{ id: 'old', title: 'Earlier week' }] });
  let date = '2026-10-17'; const hook = await renderHook(() => useDeviceCalendar(date, true));
  await waitFor(() => expect(hook.result.current.discoveryEvents).toHaveLength(1));
  let finish!: (value: any) => void;
  (deviceCalendar.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  date = '2026-10-24'; await hook.rerender(undefined);
  expect(hook.result.current.discoveryReady).toBe(false); expect(hook.result.current.discoveryEvents).toEqual([]);
  await act(async () => finish({ calendar: binding, items: [{ id: 'new', title: 'Later week' }] }));
  expect(hook.result.current.discoveryEvents[0].title).toBe('Later week'); await hook.unmount();
});
it('fences stale Google read responses when app timezone changes while request is in flight', async () => {
  let release!: (value: any) => void;
  (calendarApi.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const hook = await renderHook(() => useCalendar('2026-10-26', true));
  await waitFor(() => expect(calendarApi.events).toHaveBeenCalled());
  mockZone = 'America/New_York'; setAppTimezonePreference(mockZone);
  await hook.rerender(undefined);
  await act(async () => { release({ ...status, items: [{ id: 'stale', title: 'Old zone', date: '2026-10-26', start: '07:00' }] }); });
  expect(hook.result.current.events.some(item => item.id === 'stale')).toBe(false);
  await hook.unmount();
});
let nativeChanged: () => void, removed: jest.Mock;
beforeEach(() => {
  jest.useFakeTimers(); jest.clearAllMocks(); mockFocused = true; mockOwner = 'owner-a';
  // Reset queued provider responses without destroying React Native's listener stubs.
  for (const service of [SecureStore, calendarApi, deviceCalendar]) {
    for (const method of Object.values(service)) if (jest.isMockFunction(method)) method.mockReset();
  }
  (authorizeCalendar as jest.Mock).mockReset().mockResolvedValue({ serverAuthCode: 'synthetic-grant' });
  (calendarApi.start as jest.Mock).mockResolvedValue({ attemptId: 'attempt', serverClientId: 'synthetic-client' });
  (calendarApi.exchange as jest.Mock).mockResolvedValue({ ...status, calendarId: null });
  (calendarApi.calendars as jest.Mock).mockResolvedValue({ items: [{ id: 'primary', name: 'Primary', primary: true }], nextPageToken: null });
  (calendarApi.select as jest.Mock).mockResolvedValue({ ...status, calendarId: 'primary' });
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active', writable: true });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => key === 'lens-device-calendar-owner-a' ? JSON.stringify(binding) : null);
  (SecureStore.deleteItemAsync as jest.Mock).mockResolvedValue(undefined);
  (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  (deviceCalendar.createStatus as jest.Mock).mockResolvedValue({ state: 'unknown' });
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...status, items: [] });
  (calendarApi.status as jest.Mock).mockResolvedValue(status); (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: false });
  (calendarApi.colors as jest.Mock).mockResolvedValue({ calendarId: status.calendarId, generation: status.generation, items: [{ key: '1', color: '#90CAF9', name: 'Light blue' }] });
  (deviceCalendar.permission as jest.Mock).mockResolvedValue(undefined);
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding]);
  (deviceCalendar.colors as jest.Mock).mockResolvedValue([]);
  (deviceCalendar.events as jest.Mock).mockResolvedValue({ calendar: binding, items: [] });
  removed = jest.fn(); (deviceCalendar.observe as jest.Mock).mockImplementation(callback => { nativeChanged = callback; return { remove: removed }; });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
it('keeps the same Google week visible on tab return while the cache reloads', async () => {
  const event = { id: 'keep', title: 'Saved appointment', date: '2026-10-17', start: '09:00' };
  (calendarApi.events as jest.Mock).mockResolvedValueOnce({ ...status, items: [event] });
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.events).toEqual([event]));
  mockFocused = false;
  await hook.rerender(undefined);
  expect(hook.result.current.events).toEqual([event]);
  let finish!: (value: unknown) => void;
  (calendarApi.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mockFocused = true;
  await hook.rerender(undefined);
  expect(hook.result.current.events).toEqual([event]);
  await act(async () => finish({ ...status, items: [] }));
  expect(hook.result.current.events).toEqual([]);
});

it('keeps the same device week visible while it refreshes on tab return', async () => {
  const event = { id: 'keep', title: 'Saved appointment', date: '2026-10-17', start: '09:00' };
  (deviceCalendar.events as jest.Mock).mockResolvedValueOnce({ calendar: binding, items: [event] });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(1));
  mockFocused = false;
  await hook.rerender(undefined);
  expect(hook.result.current.events).toHaveLength(1);
  let finish!: (value: unknown) => void;
  (deviceCalendar.events as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mockFocused = true;
  await hook.rerender(undefined);
  expect(hook.result.current.events).toHaveLength(1);
  await act(async () => finish({ calendar: binding, items: [] }));
  expect(hook.result.current.events).toEqual([]);
});

it('authorizes Google once then selects its actual primary, without disconnect or Lens sign-in', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17', false));
  let result: any; await act(async () => { result = await hook.result.current.connect(); });
  expect(authorizeCalendar).toHaveBeenCalledWith('synthetic-client', undefined);
  expect(calendarApi.exchange).toHaveBeenCalledTimes(1); expect(calendarApi.select).toHaveBeenCalledWith('synthetic-token', 'primary');
  expect(result.calendarId).toBe('primary'); expect(calendarApi.disconnect).not.toHaveBeenCalled(); await hook.unmount();
});
it('finishes Google connection and reports phases without waiting for initial event synchronization', async () => {
  let releaseGrant!: (value: any) => void, releaseSync!: (value: any) => void;
  (authorizeCalendar as jest.Mock).mockImplementation(() => new Promise(resolve => { releaseGrant = resolve; }));
  (calendarApi.sync as jest.Mock).mockImplementation(() => new Promise(resolve => { releaseSync = resolve; }));
  const hook = await renderHook(() => useCalendar('2026-10-17', false));
  let action!: Promise<any>; await act(async () => { action = hook.result.current.connect(); });
  expect(hook.result.current.connectionPhase).toBe('choosing');
  let result: any; await act(async () => { releaseGrant({ serverAuthCode: 'synthetic-grant' }); result = await action; });
  expect(result.calendarId).toBe('primary'); expect(hook.result.current.connectionPhase).toBeNull(); expect(hook.result.current.busy).toBe(false);
  expect(calendarApi.sync).toHaveBeenCalledWith('synthetic-token', expect.any(String), expect.any(String), 'automatic');
  await hook.unmount(); await act(async () => { releaseSync({ accepted: true }); });
});
it('continues a valid existing Google calendar without another grant or selection', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17', false));
  let result: any; await act(async () => { result = await hook.result.current.continueConnection(); });
  expect(result.calendarId).toBe(status.calendarId); expect(authorizeCalendar).not.toHaveBeenCalled(); expect(calendarApi.select).not.toHaveBeenCalled();
  await hook.unmount();
});
it('keeps the previous Google connection on cancelled account choice and forwards a renewal account hint', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17', false));
  await act(async () => { await hook.result.current.inspect(); });
  (authorizeCalendar as jest.Mock).mockRejectedValue({ code: 'CALENDAR_CANCELLED' });
  await act(async () => { await hook.result.current.connect('previous@example.com'); });
  expect(authorizeCalendar).toHaveBeenCalledWith('synthetic-client', 'previous@example.com');
  expect(hook.result.current.status?.calendarId).toBe(status.calendarId); expect(calendarApi.exchange).not.toHaveBeenCalled(); expect(calendarApi.disconnect).not.toHaveBeenCalled();
  expect(hook.result.current.actionError).toBe('CALENDAR_CANCELLED'); await hook.unmount();
});
it.each(['owner', 'focus', 'source'])('does not exchange a Google grant after %s changes during native consent', async change => {
  let resolve!: (value: any) => void; (authorizeCalendar as jest.Mock).mockImplementation(() => new Promise(done => { resolve = done; }));
  let enabled = false; const hook = await renderHook(() => useCalendar('2026-10-17', enabled));
  let action!: Promise<any>; await act(async () => { action = hook.result.current.connect(); });
  if (change === 'owner') mockOwner = 'other'; else if (change === 'focus') mockFocused = false;
  enabled = change === 'source'; await hook.rerender({});
  await act(async () => { resolve({ serverAuthCode: 'late-synthetic-grant' }); await action; });
  expect(calendarApi.exchange).not.toHaveBeenCalled(); expect(calendarApi.disconnect).not.toHaveBeenCalled(); await hook.unmount();
});
it('does not guess a Google primary when metadata is missing after successful exchange', async () => {
  (calendarApi.calendars as jest.Mock).mockResolvedValue({ items: [{ id: 'not-primary', name: 'Other', primary: false }], nextPageToken: null });
  const hook = await renderHook(() => useCalendar('2026-10-17', false));
  let result: any; await act(async () => { result = await hook.result.current.connect(); });
  expect(result).toBeUndefined(); expect(hook.result.current.status?.status).toBe('connected'); expect(hook.result.current.status?.calendarId).toBeNull();
  expect(calendarApi.select).not.toHaveBeenCalled(); expect(calendarApi.disconnect).not.toHaveBeenCalled(); await hook.unmount();
});
it('issues a manual refresh receipt only after its job finishes with a new synced snapshot', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe(status.calendarId));
  const job = { id: 'manual-job', state: 'running', retryAt: new Date().toISOString(), window: calendarRange('2026-10-17') };
  (calendarApi.sync as jest.Mock).mockResolvedValue({ ...status, accepted: true, syncJob: job });
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.refreshReceipt).toBeNull();
  const done = { ...status, lastSyncedAt: '2026-10-18T10:00:00Z', syncJob: { ...job, state: 'done' } };
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...done, items: [] }); (calendarApi.status as jest.Mock).mockResolvedValue(done);
  await act(async () => { await jest.advanceTimersByTimeAsync(3500); });
  expect(hook.result.current.refreshReceipt).toContain('manual-job');
  const receipt = hook.result.current.refreshReceipt; await act(async () => { await jest.advanceTimersByTimeAsync(3500); });
  expect(hook.result.current.refreshReceipt).toBe(receipt); await hook.unmount();
});
it('automatically discovers later native accounts and reads their external events without selecting write targets', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), accountName: 'new@example.com', visible: true, syncEvents: true };
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding]);
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.restored && !hook.result.current.busy).toBe(true));
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '43' ? other : binding, items: id === '43' ? [{ id: 'external', title: 'Added outside Lens', date: '2026-10-17', endDate: '2026-10-17', start: '09:00', end: '10:00' }] : [] }));
  await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(700); });
  await waitFor(() => expect(hook.result.current.events.some(item => item.title === 'Added outside Lens' && item.deviceCalendar?.id === '43')).toBe(true));
  expect(hook.result.current.binding?.id).toBe('42'); expect(deviceCalendar.write).not.toHaveBeenCalled();
  await hook.unmount();
});
it('excludes native hidden/unsynced calendars from all mode and observes external edits and deletions', async () => {
  const active = { ...binding, id: '43', identity: 'b'.repeat(64), accountName: 'second@example.com', visible: true, syncEvents: true };
  const hidden = { ...active, id: '44', visible: false }, unsynced = { ...active, id: '45', syncEvents: false };
  let title = 'External first';
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, active, hidden, unsynced]);
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : active, items: id === '43' && title ? [{ id: 'same', title }] : [] }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.events[0]?.title).toBe(title));
  expect(hook.result.current.bindings.map(item => item.id)).toEqual(['42', '43']);
  expect((deviceCalendar.events as jest.Mock).mock.calls.map(([id]) => id)).not.toContain('44');
  expect((deviceCalendar.events as jest.Mock).mock.calls.map(([id]) => id)).not.toContain('45');
  title = 'External edited'; await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(600); });
  expect(hook.result.current.events[0]?.title).toBe(title);
  title = ''; await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(600); });
  expect(hook.result.current.events).toEqual([]); expect(deviceCalendar.write).not.toHaveBeenCalled(); expect(deviceCalendar.remove).not.toHaveBeenCalled();
  await hook.unmount();
});
it('keeps explicit saved filters while discovering later account destinations without auto-writing', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), accountName: 'second@example.com' };
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => key === 'lens-device-calendar-owner-a' ? JSON.stringify({ version: 2, calendars: [binding], destinationId: binding.id, viewMode: 'filtered' }) : null);
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.options).toHaveLength(2));
  expect(hook.result.current.bindings).toEqual([binding]); expect(hook.result.current.viewMode).toBe('filtered');
  expect((deviceCalendar.events as jest.Mock).mock.calls.some(([id]) => id === '43')).toBe(false);
  expect(deviceCalendar.write).not.toHaveBeenCalled(); await hook.unmount();
});
it('continues discovery after all old device calendars disappear and later reappear', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.bindings).toHaveLength(1));
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([]);
  await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(600); });
  expect(hook.result.current.bindings).toEqual([]); expect(hook.result.current.linked).toBe(true);
  const later = { ...binding, id: '55', identity: 'c'.repeat(64) };
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([later]);
  (deviceCalendar.events as jest.Mock).mockResolvedValue({ calendar: later, items: [{ id: 'later', title: 'New account event' }] });
  await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(600); });
  expect(hook.result.current.events[0]?.title).toBe('New account event'); expect(hook.result.current.binding).toBeNull(); expect(deviceCalendar.write).not.toHaveBeenCalled();
  await hook.unmount();
});
it('discovers an unwatched writable destination without opting it into reads, then shows its confirmed copy', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), accountName: 'two@example.com' };
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify({ version: 2, calendars: [binding], destinationId: binding.id, viewMode: 'filtered' })]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  (deviceCalendar.colors as jest.Mock).mockResolvedValue([{ key: 'native-sky', color: '#90CAF9', name: 'Sky' }]);
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  (deviceCalendar.write as jest.Mock).mockResolvedValue({ id: 'new' });
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : other, items: id === '43' ? [{ id: 'new', title: 'New copy', date: '2026-10-17', endDate: '2026-10-17', start: '09:00', end: '10:00' }] : [] }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.bindings.length === 1).toBe(true));
  await act(async () => { await hook.result.current.showCalendars(); });
  expect(hook.result.current.options).toHaveLength(2); expect(hook.result.current.bindings).toHaveLength(1);
  expect(deviceCalendar.write).not.toHaveBeenCalled(); expect(deviceCalendar.events).not.toHaveBeenCalledWith('43', expect.anything(), expect.anything(), expect.anything());
  let palette: any; await act(async () => { palette = await hook.result.current.createColors([other]); });
  expect(palette).toEqual([{ key: '#90CAF9', color: '#90CAF9', name: 'Sky' }]);
  await act(async () => { await hook.result.current.createCopies({ title: 'New copy', date: '2026-10-17', start: '09:00', end: '10:00', colorKey: '#90CAF9' }, [other]); });
  expect(deviceCalendar.write).toHaveBeenCalledTimes(1);
  expect(deviceCalendar.write).toHaveBeenCalledWith('owner-a', expect.objectContaining({ calendarId: '43', deviceIdentity: other.identity, colorKey: 'native-sky' }), expect.any(Function));
  await waitFor(() => expect(hook.result.current.events.some(event => event.title === 'New copy' && event.deviceCalendar?.id === '43')).toBe(true));
  expect(JSON.parse(rows.get('lens-device-calendar-owner-a')!).calendars).toHaveLength(2);
  await hook.unmount();
});
it.each(['owner', 'focus', 'disabled'])('discards catalog completion after %s scope changes', async kind => {
  let complete!: (items: any[]) => void;
  (deviceCalendar.calendars as jest.Mock).mockResolvedValueOnce([binding]).mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const hook = await renderHook((props: { enabled: boolean }) => useDeviceCalendar('2026-10-17', props.enabled), { initialProps: { enabled: true } });
  await waitFor(() => expect(hook.result.current.restored && !hook.result.current.busy).toBe(true));
  let pending!: Promise<unknown>; await act(async () => { pending = hook.result.current.showCalendars(); });
  if (kind === 'owner') mockOwner = 'owner-b'; if (kind === 'focus') mockFocused = false;
  await hook.rerender({ enabled: kind !== 'disabled' });
  await act(async () => { complete([binding, { ...binding, id: '99' }]); await pending; });
  expect(hook.result.current.options).toEqual(kind === 'owner' ? [] : [binding]); expect(deviceCalendar.write).not.toHaveBeenCalled();
  await hook.unmount();
});
it('keeps explicit destination discovery when a same-scope background read refreshes the catalog', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64) };
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.restored && !hook.result.current.busy && hook.result.current.options.length === 1).toBe(true));
  let complete!: (items: any[]) => void;
  (deviceCalendar.calendars as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; })).mockResolvedValue([binding, other]);
  let pending!: Promise<unknown>;
  await act(async () => { pending = hook.result.current.showCalendars(); });
  await act(async () => { await hook.result.current.refresh(); });
  await waitFor(() => expect(hook.result.current.options).toHaveLength(2));
  let result: unknown;
  await act(async () => { complete([binding, other]); result = await pending; });
  expect(result).toEqual([binding, other]);
  expect(deviceCalendar.write).not.toHaveBeenCalled();
  await hook.unmount();
});
it('rejects rapid manual refresh and foreground provider calls while authoritative cooldown is active', async () => {
  const paused = { ...status, serverNow: '2026-10-18T10:00:00Z', retryAt: '2026-10-18T10:01:00Z' };
  (calendarApi.events as jest.Mock).mockResolvedValue({ ...paused, items: [] }); (calendarApi.status as jest.Mock).mockResolvedValue(paused);
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.retryAt).toBe(paused.retryAt));
  await act(async () => { await Promise.all([hook.result.current.refresh(), hook.result.current.refresh(), hook.result.current.refresh(false)]); });
  expect(calendarApi.sync).not.toHaveBeenCalled(); expect(hook.result.current.refreshBlocked).toBe(true);
  await hook.unmount();
});
it('drops a queued manual refresh when the in-flight request establishes a cooldown', async () => {
  let complete!: (value: any) => void;
  (calendarApi.sync as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(calendarApi.sync).toHaveBeenCalledTimes(1));
  await act(async () => { await hook.result.current.refresh(); });
  await act(async () => { complete({ ...status, accepted: false, serverNow: '2026-10-18T10:00:00Z', retryAt: '2026-10-18T10:01:00Z' }); });
  expect(calendarApi.sync).toHaveBeenCalledTimes(1); expect(hook.result.current.refreshBlocked).toBe(true);
  await hook.unmount();
});
it.each(['DEVICE_CALENDAR_REMOVED', 'DEVICE_CALENDAR_READ_ONLY', 'DEVICE_CALENDAR_PERMISSION_REQUIRED'])('does not write a discovered destination rejected by fresh native preflight: %s', async code => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), accountName: 'other@example.com' };
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify(binding)]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  (deviceCalendar.preflightCreate as jest.Mock).mockRejectedValue(new Error(code));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.restored).toBe(true));
  await act(async () => { await hook.result.current.showCalendars(); });
  await act(async () => { await hook.result.current.createCopies({ title: 'No write', date: '2026-10-17', start: '09:00', end: '10:00' }, [other]); });
  expect(deviceCalendar.write).not.toHaveBeenCalled(); expect(hook.result.current.bindings).toHaveLength(2);
  expect(hook.result.current.createBatch?.children[0]).toMatchObject({ state: 'failed', error: code });
  await hook.unmount();
});
it('allows explicit device catalog discovery while switching from the Google source', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', false));
  await act(async () => { await hook.result.current.showCalendars(); });
  expect(hook.result.current.options).toEqual([binding]); expect(deviceCalendar.events).not.toHaveBeenCalled(); expect(deviceCalendar.write).not.toHaveBeenCalled();
  await hook.unmount();
});
it('returns only a current Google source palette to the create form and reports loading failure honestly', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe(status.calendarId));
  await act(async () => { expect(await hook.result.current.loadColors()).toEqual([{ key: '1', color: '#90CAF9', name: 'Light blue' }]); });
  (calendarApi.colors as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { expect(await hook.result.current.loadColors()).toBeUndefined(); });
  expect(hook.result.current.colorError).toBe(true); await hook.unmount();
});
it.each(['owner', 'focus', 'generation'])('does not return a late Google palette after %s changes', async kind => {
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe(status.calendarId));
  let release!: (value: any) => void;
  (calendarApi.colors as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  let operation!: Promise<unknown>;
  await act(async () => { operation = hook.result.current.loadColors(); });
  if (kind === 'owner') mockOwner = 'owner-b'; else if (kind === 'focus') mockFocused = false;
  if (kind !== 'generation') await hook.rerender(undefined);
  await act(async () => { release({ calendarId: status.calendarId, generation: kind === 'generation' ? status.generation + 1 : status.generation, items: [{ key: 'stale', color: '#90CAF9', name: 'Stale' }] }); expect(await operation).toBeUndefined(); });
  expect(hook.result.current.colors).toEqual([]); await hook.unmount();
});
it('blocks duplicate batch submission while one dispatch is waiting', async () => {
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify(binding)]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async key => { rows.delete(key); });
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  let release!: (value: { id: string }) => void;
  (deviceCalendar.write as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.bindings.length === 1).toBe(true));
  const draft = { title: 'test', date: '2026-10-17', start: '09:00', end: '10:00' };
  let first!: Promise<unknown>;
  await act(async () => { first = hook.result.current.createCopies(draft, [binding]); });
  await waitFor(() => expect(deviceCalendar.write).toHaveBeenCalledTimes(1));
  await act(async () => { expect(await hook.result.current.createCopies(draft, [binding])).toBeUndefined(); });
  await act(async () => { release({ id: 'saved' }); await first; }); expect(deviceCalendar.write).toHaveBeenCalledTimes(1); await hook.unmount();
});
it.each(['storage', 'permission', 'identity'])('blocks native insertion for %s failure in multi-create', async kind => {
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify(binding)]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { if (kind === 'storage') throw new Error('full'); rows.set(key, value); });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async key => { rows.delete(key); });
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.bindings.length === 1).toBe(true));
  if (kind === 'permission') (deviceCalendar.permission as jest.Mock).mockRejectedValueOnce(new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED'));
  await act(async () => { await hook.result.current.createCopies({ title: 'test', date: '2026-10-17', start: '09:00', end: '10:00' }, [{ ...binding, ...(kind === 'identity' ? { identity: 'c'.repeat(64) } : {}) }]); });
  expect(deviceCalendar.write).not.toHaveBeenCalled();
  if (kind === 'storage') expect(hook.result.current.error).toBe('DEVICE_CALENDAR_STORAGE_FAILED');
  await hook.unmount();
});
it('creates two independent native events, journals results and restores without automatic writes', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), name: 'Other', accountName: 'two@example.com' };
  const first = { ...binding, accountName: 'one@example.com' };
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([first, other]);
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify({ version: 2, calendars: [first, other], destinationId: '42' })]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async key => { rows.delete(key); });
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? first : other, items: [{ id: 'same', title: 'test', date: '2026-10-17', endDate: '2026-10-17', start: '09:00', end: '10:00' }] }));
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  (deviceCalendar.write as jest.Mock).mockImplementation(async (_owner, input) => ({ id: input.calendarId }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.events.length === 2).toBe(true));
  let result: any; await act(async () => { result = await hook.result.current.createCopies({ title: 'test', date: '2026-10-17', start: '09:00', end: '10:00' }, [first, other]); });
  expect(result.children.map((child: any) => child.state)).toEqual(['done', 'done']); expect(deviceCalendar.write).toHaveBeenCalledTimes(2);
  expect(new Set((deviceCalendar.write as jest.Mock).mock.calls.map(([, input]) => input.clientRequestId)).size).toBe(2);
  expect(new Set(hook.result.current.events.map(event => event.id)).size).toBe(2);
  await hook.unmount(); (deviceCalendar.write as jest.Mock).mockClear();
  const restored = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(restored.result.current.createBatch?.children.every(child => child.state === 'done')).toBe(true));
  expect(deviceCalendar.write).not.toHaveBeenCalled(); await restored.unmount();
});
it('stops remaining batch writes after owner changes while retaining old-owner progress', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), name: 'Other' };
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify({ version: 2, calendars: [binding, other], destinationId: '42' })]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async key => { rows.delete(key); });
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : other, items: [] }));
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  let release!: (value: { id: string }) => void;
  (deviceCalendar.write as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.bindings.length === 2).toBe(true));
  let operation!: Promise<unknown>;
  await act(async () => { operation = hook.result.current.createCopies({ title: 'test', date: '2026-10-17', start: '09:00', end: '10:00' }, [binding, other]); });
  await waitFor(() => expect(deviceCalendar.write).toHaveBeenCalledTimes(1));
  mockOwner = 'owner-b'; await hook.rerender(undefined); await act(async () => { release({ id: 'confirmed' }); await operation; });
  expect(deviceCalendar.write).toHaveBeenCalledTimes(1); expect(hook.result.current.createBatch).toBeNull(); await hook.unmount();
});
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
const otherBinding = { ...binding, id: '43', identity: 'b'.repeat(64), name: 'Device', accountName: 'other@example.com', writable: true };
function multipleDeviceSources(destinationId: string | null = '42') {
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(JSON.stringify({ version: 2, calendars: [binding, otherBinding], destinationId }));
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, otherBinding]);
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : otherBinding, items: [{ id: '5:occurrence', nativeId: '5', title: 'Same title', editable: true }] }));
}
it('merges same-name multi-account calendars without title/time deduplication', async () => {
  multipleDeviceSources();
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  expect(new Set(hook.result.current.events.map(event => event.id)).size).toBe(2);
  expect(hook.result.current.events.map(event => event.deviceCalendar?.id)).toEqual(['42', '43']);
  expect(hook.result.current.binding?.id).toBe('42');
  await act(async () => { nativeChanged(); await jest.advanceTimersByTimeAsync(500); });
  expect(deviceCalendar.events).toHaveBeenCalledTimes(4); await hook.unmount();
});
it('retains successful source events when another account fails, and recovers on refresh', async () => {
  multipleDeviceSources(null);
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => {
    if (id === '43') throw new Error('DEVICE_CALENDAR_REMOVED');
    return { calendar: binding, items: [{ id: '5', editable: true }] };
  });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.readErrors).toHaveLength(1));
  expect(hook.result.current.events).toHaveLength(1); expect(hook.result.current.error).toBeNull(); expect(hook.result.current.binding).toBeNull();
  expect(hook.result.current.readErrors[0]).toEqual({ calendar: otherBinding, code: 'DEVICE_CALENDAR_REMOVED' });
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : otherBinding, items: [] }));
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.readErrors).toEqual([]); expect(hook.result.current.refreshing).toBe(false); await hook.unmount();
});
it('saves a versioned selection and rejects a reused calendar ID before persisting', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', false));
  await waitFor(() => expect(hook.result.current.restored).toBe(true));
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, otherBinding]);
  await act(async () => { await hook.result.current.saveSelection([binding, otherBinding], '43'); });
  expect(hook.result.current.bindings).toHaveLength(2); expect(hook.result.current.binding?.id).toBe('43');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('lens-device-calendar-owner-a', JSON.stringify({ version: 2, calendars: [binding, otherBinding], destinationId: '43', viewMode: 'filtered' }));
  (SecureStore.setItemAsync as jest.Mock).mockClear();
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([{ ...binding, identity: 'c'.repeat(64) }]);
  await act(async () => { await hook.result.current.saveSelection([binding], '42'); });
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled(); expect(hook.result.current.binding?.id).toBe('43'); await hook.unmount();
});
it('does not change the selected sources when storage fails', async () => {
  multipleDeviceSources();
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('DEVICE_CALENDAR_STORAGE_FAILED'));
  await act(async () => { await hook.result.current.saveSelection([otherBinding], '43'); });
  expect(hook.result.current.bindings).toHaveLength(2); expect(hook.result.current.binding?.id).toBe('42');
  expect(hook.result.current.events).toHaveLength(2); await hook.unmount();
});
it('reloads the agenda even when explicitly saving the same calendar selection', async () => {
  multipleDeviceSources();
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  await act(async () => { await hook.result.current.saveSelection([binding, otherBinding], '42'); await jest.advanceTimersByTimeAsync(500); });
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  expect(deviceCalendar.events).toHaveBeenCalledTimes(4); await hook.unmount();
});
it('rejects a readback with a changed identity rather than mixing another account events', async () => {
  multipleDeviceSources();
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : { ...otherBinding, identity: 'c'.repeat(64) }, items: [{ id: '5' }] }));
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.readErrors).toHaveLength(1));
  expect(hook.result.current.events).toHaveLength(1); expect(hook.result.current.readErrors[0].code).toBe('DEVICE_CALENDAR_SOURCE_CHANGED'); await hook.unmount();
});
it('writes to an explicitly selected non-default calendar and keeps deletes source-scoped', async () => {
  multipleDeviceSources();
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  const write = { ...deviceInput, calendarId: '43', deviceIdentity: otherBinding.identity };
  await act(async () => { expect(await hook.result.current.submit(write)).toEqual({ saved: true }); });
  expect(deviceCalendar.write).toHaveBeenLastCalledWith('owner-a', write);
  (deviceCalendar.events as jest.Mock).mockRejectedValue(new Error('DEVICE_CALENDAR_UNAVAILABLE'));
  await act(async () => { expect(await hook.result.current.remove({ kind: 'delete', clientRequestId: 'delete', confirmed: true, calendarId: '43', deviceIdentity: otherBinding.identity, generation: 0, eventId: '5', etag: 'v1' })).toEqual({ saved: true }); });
  expect(deviceCalendar.remove).toHaveBeenLastCalledWith('owner-a', expect.objectContaining({ calendarId: '43', deviceIdentity: otherBinding.identity }));
  await hook.unmount();
});
it('ignores an older palette response after switching the form calendar', async () => {
  multipleDeviceSources();
  let finish!: (colors: any) => void;
  (deviceCalendar.colors as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([{ key: '2', color: 'blue' }]);
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(2));
  let first!: Promise<void>;
  await act(async () => { first = hook.result.current.loadColors(binding as any); });
  await act(async () => { await hook.result.current.loadColors(otherBinding as any); });
  await act(async () => { finish([{ key: '1', color: 'red' }]); await first; });
  expect(hook.result.current.colors).toEqual([{ key: '2', color: 'blue' }]); await hook.unmount();
});
it('restores device binding and debounces multiple native changes into one read', async () => {
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(deviceCalendar.events).toHaveBeenCalledTimes(1));
  expect(hook.result.current.binding?.id).toBe('42');
  await act(async () => { nativeChanged(); nativeChanged(); nativeChanged(); await jest.advanceTimersByTimeAsync(500); });
  expect(deviceCalendar.events).toHaveBeenCalledTimes(2); await hook.unmount(); expect(removed).toHaveBeenCalled();
});
it.each(['select', 'disconnect'])('does not let delayed persisted restore undo explicit %s', async action => {
  let restore!: (value: string) => void;
  (SecureStore.getItemAsync as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { restore = resolve; }));
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, otherBinding]);
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', false));
  await act(async () => {
    if (action === 'select') await hook.result.current.saveSelection([otherBinding], '43');
    else await hook.result.current.disconnect();
    restore(JSON.stringify(binding));
  });
  expect(hook.result.current.binding?.id || null).toBe(action === 'select' ? '43' : null);
  expect(hook.result.current.bindings).toHaveLength(action === 'select' ? 1 : 0);
  expect(hook.result.current.restored).toBe(true); await hook.unmount();
});
it('keeps read-only calendars viewable but refuses even an explicit mutation on them', async () => {
  const readOnly = { ...binding, writable: false };
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(JSON.stringify({ version: 2, calendars: [readOnly], destinationId: null }));
  (deviceCalendar.events as jest.Mock).mockResolvedValue({ calendar: readOnly, items: [{ id: 'readonly', editable: true }] });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-16', true));
  await waitFor(() => expect(hook.result.current.events).toHaveLength(1));
  expect(hook.result.current.events[0].editable).toBe(false);
  await act(async () => { expect(await hook.result.current.submit(deviceInput)).toEqual({ saved: false, error: 'DEVICE_CALENDAR_READ_ONLY' }); });
  expect(deviceCalendar.write).not.toHaveBeenCalled(); await hook.unmount();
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
  expect(hook.result.current.events.map(event => event.nativeId)).toEqual(['1', '2', '3']);
  expect(hook.result.current.events.map(event => event.id)).toEqual(['1', '2', '3'].map(id => `${binding.id}:${binding.identity}:${id}`));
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

it.each(['owner', 'source', 'focus', 'generation'])('Part3 refuses a late delete retry after %s changes', async change => {
  let enabled = true;
  const hook = await renderHook(() => useCalendar('2026-10-17', enabled));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe('google-1'));
  const input = { kind: 'delete' as const, clientRequestId: 'recovery-delete', confirmed: true as const, calendarId: 'google-1', generation: change === 'generation' ? 3 : 2, eventId: 'saved-event', etag: 'v1' };
  (calendarApi.remove as jest.Mock).mockResolvedValueOnce({ clientRequestId: input.clientRequestId, state: 'unknown', event: null });
  await act(async () => { await hook.result.current.submit(input); });
  let finish!: (value: any) => void;
  (calendarApi.operation as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let checking!: Promise<unknown>;
  await act(async () => { checking = hook.result.current.retryOperation(); });
  if (change === 'owner') mockOwner = 'owner-b';
  if (change === 'source') enabled = false;
  if (change === 'focus') mockFocused = false;
  await hook.rerender(undefined);
  await act(async () => { finish({ clientRequestId: input.clientRequestId, state: 'unknown', event: null }); await checking; });
  expect(calendarApi.retryDelete).not.toHaveBeenCalled(); expect(calendarApi.remove).toHaveBeenCalledTimes(1);
  await hook.unmount();
});
it('Part3 checks a lost response and accepts a done receipt without another write', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe('google-1'));
  const input = { clientRequestId: 'same-confirmed-id', confirmed: true as const, calendarId: 'google-1', generation: 2, title: 'Synthetic recovery', date: '2026-10-17', start: '09:00', end: '10:00', timezone: 'UTC' };
  (calendarApi.write as jest.Mock).mockRejectedValueOnce({ code: 'NETWORK' });
  await act(async () => { await hook.result.current.submit(input); });
  (calendarApi.operation as jest.Mock).mockResolvedValueOnce({ clientRequestId: input.clientRequestId, state: 'done', event: { id: 'saved-once', ...input } });
  await act(async () => { await hook.result.current.retryOperation(); });
  expect(calendarApi.operation).toHaveBeenCalledWith('synthetic-token', input.clientRequestId);
  expect(calendarApi.write).toHaveBeenCalledTimes(1); expect(hook.result.current.events.some(item => item.id === 'saved-once')).toBe(true);
  await hook.unmount();
});
it('Part3 reuses the confirmed request only when lookup says not found in the current source', async () => {
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.status?.calendarId).toBe('google-1'));
  const input = { clientRequestId: 'same-not-found-id', confirmed: true as const, calendarId: 'google-1', generation: 2, title: 'Synthetic', date: '2026-10-17', start: '09:00', end: '10:00', timezone: 'UTC' };
  (calendarApi.write as jest.Mock).mockRejectedValueOnce({ code: 'NETWORK' }).mockResolvedValueOnce({ clientRequestId: input.clientRequestId, state: 'done', event: { id: 'saved', ...input } });
  await act(async () => { await hook.result.current.submit(input); });
  (calendarApi.operation as jest.Mock).mockRejectedValueOnce({ code: 'CALENDAR_OPERATION_NOT_FOUND' });
  await act(async () => { await hook.result.current.retryOperation(); });
  expect((calendarApi.write as jest.Mock).mock.calls.map(call => call[1])).toEqual([input, input]);
  await hook.unmount();
});
it.each(['expired', 'corrupt'])('Part3 does not replay an %s recovery record', async kind => {
  const input = { clientRequestId: 'expired-id', confirmed: true, calendarId: 'google-1', generation: 2, title: 'Synthetic' };
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => key === 'lens-calendar-operation-owner-a' ? kind === 'expired' ? JSON.stringify({ input, confirmedAt: Date.now() - 25 * 3600000 }) : '{bad-json' : null);
  const hook = await renderHook(() => useCalendar('2026-10-17'));
  await waitFor(() => expect(hook.result.current.actionError).toBe(kind === 'expired' ? 'CALENDAR_OPERATION_EXPIRED' : 'CALENDAR_OPERATION_RECOVERY_FAILED'));
  expect(calendarApi.write).not.toHaveBeenCalled(); expect(calendarApi.remove).not.toHaveBeenCalled(); expect(calendarApi.retryDelete).not.toHaveBeenCalled();
  await hook.unmount();
});
it('links confirmed copies by native ID, updates them through the native edit path and hides them from another account', async () => {
  const other = { ...binding, id: '43', identity: 'b'.repeat(64), name: 'Other', accountName: 'two@example.com' };
  (deviceCalendar.calendars as jest.Mock).mockResolvedValue([binding, other]);
  const rows = new Map<string, string>([['lens-device-calendar-owner-a', JSON.stringify({ version: 2, calendars: [binding, other], destinationId: '42' })]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async key => rows.get(key) ?? null);
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key, value) => { rows.set(key, value); });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async key => { rows.delete(key); });
  const draft = { title: 'Plan', date: '2026-10-17', endDate: '2026-10-17', start: '09:00', end: '10:00', allDay: false };
  const item = { ...draft, id: 'x', location: '', note: '', recurrence: null, editable: true, etag: 'v1' };
  (deviceCalendar.events as jest.Mock).mockImplementation(async id => ({ calendar: id === '42' ? binding : other, items: [{ ...item, nativeId: id + '0' }] }));
  (deviceCalendar.preflightCreate as jest.Mock).mockResolvedValue({ state: 'valid' });
  (deviceCalendar.write as jest.Mock).mockImplementation(async (_owner, value) => ({ id: value.eventId || value.calendarId + '0' }));
  (deviceCalendar.inspect as jest.Mock).mockResolvedValue({ ...item, etag: 'copy-tag' });
  const hook = await renderHook(() => useDeviceCalendar('2026-10-17', true));
  await waitFor(() => expect(hook.result.current.batchRestored && !hook.result.current.busy && hook.result.current.events.length === 2).toBe(true));
  await act(async () => { await hook.result.current.createCopies(draft, [binding, other]); });
  const opened = hook.result.current.events.find(event => event.nativeId === '420')!;
  await waitFor(() => expect(hook.result.current.linkedCopies(opened).copies).toEqual([{ calendar: other, eventId: '430' }]));
  expect([...rows].filter(([key]) => key.startsWith('lens-calendar-links-owner-a')).map(([, value]) => value).join()).not.toContain('Plan');
  (deviceCalendar.write as jest.Mock).mockClear();
  const input = { ...draft, title: 'Moved', clientRequestId: '00000000-0000-4000-8000-0000000000ff', confirmed: true as const, calendarId: '42', deviceIdentity: binding.identity, generation: 0, timezone: 'UTC', eventId: '420', etag: 'v1', recurrence: null };
  let results: any[] = [];
  await act(async () => { results = await Promise.all([hook.result.current.updateCopies(input, opened, [{ calendar: other, eventId: '430' }]), hook.result.current.updateCopies(input, opened, [{ calendar: other, eventId: '430' }])]); });
  expect(results[0].batch.children.map((child: any) => child.state)).toEqual(['done', 'done']); expect(results[1]).toBeUndefined();
  expect((deviceCalendar.write as jest.Mock).mock.calls.map(([, value]) => [value.calendarId, value.eventId, value.etag, value.title])).toEqual([['42', '420', 'v1', 'Moved'], ['43', '430', 'copy-tag', 'Moved']]);
  expect([...rows.keys()].some(key => key.startsWith('lens-edit-batch'))).toBe(false);
  mockOwner = 'owner-b'; await hook.rerender(undefined); expect(hook.result.current.linkedCopies(opened).copies).toEqual([]); expect(hook.result.current.editBatch).toBeNull(); await hook.unmount(); mockOwner = 'owner-a';
});
