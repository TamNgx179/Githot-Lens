import { Platform } from 'react-native';
import type { DeviceCalendar } from './device-calendar';
import type { RepeatRule, CalendarColor } from '../model/calendar-options';
import { AuthFailure } from '../../auth/services/session-manager';
import { createHttpClient } from '../../../shared/api/http-client';
import { appTimezone, canonicalTimezone } from '../../../shared/preferences/timezone';
export type CalendarStatus = { configured: boolean; status: string; generation: number; calendarId: string | null; calendarName: string | null; accountEmail?: string | null; timezone: string | null; retryAt: string | null; serverNow?: string; error: string | null; lastSyncedAt: string | null; supportsLocation?: boolean;
  manualRefresh?: { blocked: boolean; reason: 'budget' | 'provider-backoff' | 'quota' | 'unavailable' | null; retryAt: string | null };
  syncJob?: { id: string; state: string; error: string | null; retryAt: string | null; window: { startDate: string; endDate: string } } | null };
export type CalendarItem = { id: string; eventTimezone?: string; startInstant?: string | null; endInstant?: string | null; deviceCalendar?: DeviceCalendar; nativeId?: string; date: string; endDate: string; title: string; start: string; end: string; location: string; note: string; allDay: boolean; etag?: string; editable: boolean; recurringEventId?: string; originalStartTime?: string; recurrence?: RepeatRule | null; colorKey?: string | null; color?: string; series?: boolean; reminderMinutes?: number | null; colorEditable?: boolean };
export type CalendarExport = {
  generation: number; calendarName: string; startDate: string; endDate: string;
  partial: true; truncated: boolean;
  items: (Pick<CalendarItem, 'title' | 'date' | 'start' | 'endDate' | 'end' | 'allDay' | 'startInstant' | 'endInstant' | 'location' | 'note'> & { timezone: string; calendarName?: string })[];
};
export type CalendarOption = { id: string; name: string; timezone: string; primary: boolean };
export type CalendarWrite = { clientRequestId: string; confirmed: true; calendarId: string; generation: number; title: string; date: string; start: string; end: string; timezone: string; eventId?: string; etag?: string; deviceIdentity?: string; location?: string; allDay?: boolean; endDate?: string; recurrence?: RepeatRule | null; colorKey?: string | null; reminderMinutes?: number | null; scope?: 'instance' | 'series'; originalStartTime?: string };
export type CalendarDelete = { kind: 'delete'; clientRequestId: string; confirmed: true; calendarId: string; generation: number; eventId: string; etag: string; deviceIdentity?: string; scope?: 'instance' | 'series'; originalStartTime?: string };
export type CalendarMutation = CalendarWrite | CalendarDelete;
export type CalendarOperation = { clientRequestId: string; state: string; error: string | null; retryAt: string | null; event: CalendarItem | null; deletedId?: string | null };
export function createCalendarApi(baseUrl: string) {
  const call = createHttpClient(baseUrl, (status, code) => new AuthFailure(status, code), 'CALENDAR_UNAVAILABLE');
  return {
    status: (token: string) => call<CalendarStatus>('calendar/connections', 'GET', undefined, token),
    exportCached: (token: string) => call<CalendarExport>('calendar/export', 'GET', undefined, token),
    colors: (token: string) => call<{ calendarId: string; generation: number; items: CalendarColor[] }>('calendar/colors', 'GET', undefined, token),
    inspectEvent: (token: string, id: string) => call<CalendarItem>('calendar/events/' + encodeURIComponent(id), 'GET', undefined, token, { timezone: appTimezone() }),
    start: (token: string) => call<{ attemptId: string; serverClientId: string }>('calendar/connections/start', 'POST', {}, token),
    exchange: (token: string, attemptId: string, serverAuthCode: string) => call<CalendarStatus>('calendar/connections/exchange', 'POST', { attemptId, serverAuthCode, consent: true }, token),
    disconnect: (token: string) => call('calendar/connections', 'DELETE', undefined, token),
    calendars: (token: string, pageToken?: string) => call<{ items: CalendarOption[]; nextPageToken: string | null }>('calendar/calendars/list', 'POST', { ...(pageToken ? { pageToken } : {}) }, token),
    select: (token: string, calendarId: string) => call<CalendarStatus>('calendar/calendars/select', 'POST', { calendarId }, token),
    events: async (token: string) => {
      const zone = appTimezone();
      const value = await call<CalendarStatus & { items: CalendarItem[]; viewTimezone?: string }>('calendar/events', 'GET', undefined, token, { timezone: zone });
      if (canonicalTimezone(value.viewTimezone) !== zone) throw new AuthFailure(503, 'CALENDAR_TIMEZONE_REBUILD_REQUIRED');
      return value;
    },
    sync: (token: string, startDate: string, endDate: string, trigger: 'manual' | 'automatic' = 'manual') => call<CalendarStatus & { accepted: boolean }>('calendar/sync', 'POST', { startDate, endDate, timezone: appTimezone(), ...(trigger === 'automatic' ? { trigger } : {}) }, token),
    write: (token: string, input: CalendarWrite) => call<CalendarOperation>('calendar/events', 'POST', input, token),
    remove: (token: string, input: CalendarDelete) => { const { kind, deviceIdentity, ...dto } = input; return call<CalendarOperation>('calendar/events/delete', 'POST', dto, token); },
    operation: (token: string, id: string) => call<CalendarOperation>('calendar/operations/' + id, 'GET', undefined, token, { timezone: appTimezone() }),
    retryDelete: (token: string, id: string) => call<CalendarOperation>('calendar/operations/' + id + '/retry', 'POST', {}, token),
  };
}
export async function authorizeCalendar(serverClientId: string, accountEmail?: string) {
  if (Platform.OS !== 'android') throw new AuthFailure(503, 'CALENDAR_ANDROID_REQUIRED');
  const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
  const native = requireOptionalNativeModule<{ authorize(id: string): Promise<{ serverAuthCode: string }>; authorizeAccount?(id: string, email: string): Promise<{ serverAuthCode: string }> }>('LensCalendar');
  if (typeof native?.authorize !== 'function') throw new AuthFailure(503, 'CALENDAR_NATIVE_REBUILD_REQUIRED');
  if (accountEmail) {
    if (!native.authorizeAccount) throw new AuthFailure(503, 'CALENDAR_NATIVE_REBUILD_REQUIRED');
    return native.authorizeAccount(serverClientId, accountEmail);
  }
  return native.authorize(serverClientId);
}
