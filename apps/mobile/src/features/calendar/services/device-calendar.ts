import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { CalendarDelete, CalendarItem, CalendarWrite } from './calendar-api';
import type { CalendarColor } from '../model/calendar-options';
import { appTimezone } from '../../../shared/preferences/timezone';

export type DeviceCalendar = { id: string; identity: string; name: string; timezone: string; writable: boolean; localOnly: boolean; accountName?: string; accountType?: string; visible?: boolean; syncEvents?: boolean };
type NativeCalendar = {
  localReminderAccess?(): Promise<boolean>;
  requestLocalReminderAccess?(): Promise<void>;
  reconcileLocalReminders?(): Promise<void>;
  deviceCalendars(): Promise<DeviceCalendar[]>;
  deviceEvents(id: string, start: string, end: string, identity: string): Promise<{ items: CalendarItem[]; calendar: DeviceCalendar }>;
  deviceWrite(input: CalendarWrite & { owner: string }): Promise<{ state: 'done'; id: string; reminderUnconfirmed?: boolean }>;
  deviceCreatePreflight(input: CalendarWrite & { owner: string }): Promise<{ state: string }>;
  deviceCreateStatus(input: CalendarWrite & { owner: string }): Promise<{ state: string; id?: string }>;
  deviceDelete(input: CalendarDelete & { owner: string }): Promise<{ state: 'done'; id: string }>;
  deviceColors(id: string, identity: string): Promise<CalendarColor[]>;
  deviceInspect(id: string, identity: string, event: string): Promise<CalendarItem>;
  deviceEventsInZone?(id: string, start: string, end: string, identity: string, timezone: string): Promise<{ items: CalendarItem[]; calendar: DeviceCalendar }>;
  deviceInspectInZone?(id: string, identity: string, event: string, timezone: string): Promise<CalendarItem>;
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
  async reminderAccess() {
    const native = module();
    if (!native.localReminderAccess) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED');
    return native.localReminderAccess();
  },
  async requestReminderAccess() {
    const native = module();
    if (!native.requestLocalReminderAccess) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED');
    return native.requestLocalReminderAccess();
  },
  async reconcileReminders() { return module().reconcileLocalReminders?.(); },
  async permission(write = false, request = false) {
    if (Platform.OS !== 'android') throw new Error('DEVICE_CALENDAR_ANDROID_REQUIRED');
    const permissions = [PermissionsAndroid.PERMISSIONS.READ_CALENDAR, ...(write ? [PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR] : [])];
    for (const permission of permissions) {
      if (await PermissionsAndroid.check(permission)) continue;
      if (!request || await PermissionsAndroid.request(permission) !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED');
    }
  },
  async calendars(request = false) { await this.permission(false, request); return module().deviceCalendars(); },
  async events(id: string, start: string, end: string, identity: string) { await this.permission(); const native = module(); if (!native.deviceEventsInZone) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceEventsInZone(id, start, end, identity, appTimezone()); },
  async write(owner: string, input: CalendarWrite, beforeWrite?: () => void) { await this.permission(true); beforeWrite?.(); return module().deviceWrite({ ...input, owner }); },
  async preflightCreate(owner: string, input: CalendarWrite) { await this.permission(true); const native = module(); if (!native.deviceCreatePreflight) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceCreatePreflight({ ...input, owner }); },
  async createStatus(owner: string, input: CalendarWrite) { await this.permission(true); const native = module(); if (!native.deviceCreateStatus) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceCreateStatus({ ...input, owner }); },
  async colors(id: string, identity: string) { await this.permission(); const native = module(); if (!native.deviceColors) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceColors(id, identity); },
  async inspect(id: string, identity: string, event: string) { await this.permission(); const native = module(); if (!native.deviceInspectInZone) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceInspectInZone(id, identity, event, appTimezone()); },
  async remove(owner: string, input: CalendarDelete) { await this.permission(true); const native = module(); if (!native.deviceDelete) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED'); return native.deviceDelete({ ...input, owner }); },
  observe(listener: () => void) { return module().addListener('onDeviceCalendarChanged', listener); },
};
