jest.mock('react-native', () => ({ Platform: { OS: 'android' }, PermissionsAndroid: {
  PERMISSIONS: { READ_CALENDAR: 'read-calendar', WRITE_CALENDAR: 'write-calendar' }, RESULTS: { GRANTED: 'granted' },
  check: jest.fn(), request: jest.fn(),
} }));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: jest.fn() }));
import { PermissionsAndroid } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { deviceCalendar, deviceError } from '../services/device-calendar';
const check = PermissionsAndroid.check as jest.Mock, request = PermissionsAndroid.request as jest.Mock;
const native = { deviceCalendars: jest.fn(), deviceEvents: jest.fn(), deviceEventsInZone: jest.fn(), deviceWrite: jest.fn(), deviceDelete: jest.fn(), addListener: jest.fn() };
beforeEach(() => { jest.clearAllMocks(); check.mockResolvedValue(true); (requireOptionalNativeModule as jest.Mock).mockReturnValue(native); });
it('checks permission and binds confirmed deletion to the native owner and source', async () => {
  const input = { kind: 'delete', confirmed: true, calendarId: '42', eventId: '5', deviceIdentity: 'identity' } as any;
  check.mockImplementation(async permission => permission === 'read-calendar');
  await expect(deviceCalendar.remove('owner-a', input)).rejects.toThrow('PERMISSION_REQUIRED'); expect(native.deviceDelete).not.toHaveBeenCalled();
  check.mockResolvedValue(true); await deviceCalendar.remove('owner-a', input); expect(native.deviceDelete).toHaveBeenCalledWith({ ...input, owner: 'owner-a' });
});
it('does not prompt or query when read permission is missing during refresh', async () => {
  check.mockResolvedValue(false);
  await expect(deviceCalendar.events('1', '2026-10-12', '2026-10-19', 'synthetic-identity')).rejects.toThrow('PERMISSION_REQUIRED');
  expect(request).not.toHaveBeenCalled(); expect(native.deviceEvents).not.toHaveBeenCalled();
});
it('requests permission only for explicit source selection and respects denial', async () => {
  check.mockResolvedValue(false); request.mockResolvedValue('denied');
  await expect(deviceCalendar.calendars(true)).rejects.toThrow('PERMISSION_REQUIRED');
  expect(request).toHaveBeenCalledWith('read-calendar'); expect(native.deviceCalendars).not.toHaveBeenCalled();
});
it('checks independent write permission without prompting during a write', async () => {
  check.mockImplementation(async permission => permission === 'read-calendar');
  await expect(deviceCalendar.write('owner-a', { confirmed: true } as any)).rejects.toThrow('PERMISSION_REQUIRED');
  expect(check).toHaveBeenCalledWith('write-calendar'); expect(native.deviceWrite).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
});
it('forwards confirmed intent with owner only to the selected native adapter', async () => {
  const input = { clientRequestId: 'id', confirmed: true, calendarId: '42' } as any;
  await deviceCalendar.write('owner-a', input);
  expect(native.deviceWrite).toHaveBeenCalledTimes(1); expect(native.deviceWrite).toHaveBeenCalledWith({ ...input, owner: 'owner-a' });
});
it('fails clearly when installed native client is too old', async () => {
  (requireOptionalNativeModule as jest.Mock).mockReturnValue({});
  await expect(deviceCalendar.calendars()).rejects.toThrow('REBUILD_REQUIRED');
});
it('normalizes static native failures', () => {
  expect(deviceError({ code: 'ERR_UNEXPECTED', message: 'Call failed: DEVICE_CALENDAR_CONFLICT' })).toBe('DEVICE_CALENDAR_CONFLICT');
  expect(deviceError({})).toBe('DEVICE_CALENDAR_UNAVAILABLE');
});
it('does not fake exact reminder access for an older native APK', async () => {
  await expect(deviceCalendar.reminderAccess()).rejects.toThrow('DEVICE_CALENDAR_REBUILD_REQUIRED');
  await expect(deviceCalendar.requestReminderAccess()).rejects.toThrow('DEVICE_CALENDAR_REBUILD_REQUIRED');
});
it('opens special reminder settings only when explicitly requested, and supports denied access', async () => {
  const localReminderAccess = jest.fn().mockResolvedValue(false), requestLocalReminderAccess = jest.fn().mockResolvedValue(undefined), reconcileLocalReminders = jest.fn().mockResolvedValue(undefined);
  (requireOptionalNativeModule as jest.Mock).mockReturnValue({ ...native, localReminderAccess, requestLocalReminderAccess, reconcileLocalReminders });
  await expect(deviceCalendar.reminderAccess()).resolves.toBe(false);
  expect(requestLocalReminderAccess).not.toHaveBeenCalled();
  await deviceCalendar.requestReminderAccess(); expect(requestLocalReminderAccess).toHaveBeenCalledTimes(1);
  await deviceCalendar.reconcileReminders(); expect(reconcileLocalReminders).toHaveBeenCalledTimes(1);
  expect(native.deviceWrite).not.toHaveBeenCalled();
});
it('requires rebuilt preflight/status bridges and never falls back to a write', async () => {
  const input = { confirmed: true, calendarId: '42' } as any;
  await expect(deviceCalendar.preflightCreate('owner-a', input)).rejects.toThrow('REBUILD_REQUIRED');
  await expect(deviceCalendar.createStatus('owner-a', input)).rejects.toThrow('REBUILD_REQUIRED'); expect(native.deviceWrite).not.toHaveBeenCalled();
});
it('binds read-only preflight and recovery to owner/source and checks permission first', async () => {
  const input = { confirmed: true, calendarId: '42', deviceIdentity: 'identity' } as any;
  const preflight = jest.fn().mockResolvedValue({ state: 'valid' }), status = jest.fn().mockResolvedValue({ state: 'unknown' });
  (requireOptionalNativeModule as jest.Mock).mockReturnValue({ ...native, deviceCreatePreflight: preflight, deviceCreateStatus: status });
  await deviceCalendar.preflightCreate('owner-a', input); await deviceCalendar.createStatus('owner-a', input);
  expect(preflight).toHaveBeenCalledWith({ ...input, owner: 'owner-a' }); expect(status).toHaveBeenCalledWith({ ...input, owner: 'owner-a' });
  check.mockResolvedValue(false); await expect(deviceCalendar.createStatus('owner-a', input)).rejects.toThrow('PERMISSION_REQUIRED'); expect(status).toHaveBeenCalledTimes(1);
});
it('rechecks the owner/source fence after asynchronous permission checks and before native insertion', async () => {
  await expect(deviceCalendar.write('owner-a', {} as any, () => { throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED'); })).rejects.toThrow('SOURCE_CHANGED');
  expect(native.deviceWrite).not.toHaveBeenCalled();
});
it('binds reads to calendar identity and the requested range', async () => {
  await deviceCalendar.events('42', '2026-10-12', '2026-10-19', 'identity-a');
  expect(native.deviceEventsInZone).toHaveBeenCalledWith('42', '2026-10-12', '2026-10-19', 'identity-a', Intl.DateTimeFormat().resolvedOptions().timeZone);
});
