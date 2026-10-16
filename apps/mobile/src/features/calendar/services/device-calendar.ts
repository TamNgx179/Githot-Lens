import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { CalendarDelete, CalendarItem, CalendarWrite } from './calendar-api';

export type DeviceCalendar = { id: string; identity: string; name: string; timezone: string; writable: boolean; localOnly: boolean };
type NativeCalendar = {
  deviceCalendars(): Promise<DeviceCalendar[]>;
  deviceEvents(id: string, start: string, end: string, identity: string): Promise<{ items: CalendarItem[]; calendar: DeviceCalendar }>;
  deviceWrite(input: CalendarWrite & { owner: string }): Promise<{ state: 'done'; id: string }>;
  deviceDelete(input: CalendarDelete & { owner: string }): Promise<{ state: 'done'; id: string }>;
  addListener(name: 'onDeviceCalendarChanged', listener: () => void): { remove(): void };
};
function module() {
  const native = requireOptionalNativeModule<NativeCalendar>('LensCalendar');
  if (Platform.OS !== 'android' || !native?.deviceCalendars) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED');
  return native;
}
export function deviceError(cause: unknown): string {
  const error = cause as { code?: string; message?: string };
  return error.message?.match(/DEVICE_CALENDAR_[A-Z_]+/)?.[0] || error.code || 'DEVICE_CALENDAR_UNAVAILABLE';
}
export const deviceCalendar = {
  async permission(write = false, request = false) {
    if (Platform.OS !== 'android') throw new Error('DEVICE_CALENDAR_ANDROID_REQUIRED');
    const permissions = [PermissionsAndroid.PERMISSIONS.READ_CALENDAR, ...(write ? [PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR] : [])];
    for (const permission of permissions) {
      if (await PermissionsAndroid.check(permission)) continue;
      if (!request || await PermissionsAndroid.request(permission) !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED');
    }
  },
  async calendars(request = false) { await this.permission(false, request); return module().deviceCalendars(); },
  async events(id: string, start: string, end: string, identity: string) { await this.permission(); return module().deviceEvents(id, start, end, identity); },
  async write(owner: string, input: CalendarWrite) { await this.permission(true); return module().deviceWrite({ ...input, owner }); },
  async remove(owner: string, input: CalendarDelete) { await this.permission(true); const native = module(); if (!native.deviceDelete) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceDelete({ ...input, owner }); },
  observe(listener: () => void) { return module().addListener('onDeviceCalendarChanged', listener); },
};
