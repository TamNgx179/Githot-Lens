import type { DeviceCalendar } from '../services/device-calendar';

export type DeviceSelection = { version: 2; calendars: DeviceCalendar[]; destinationId: string | null; viewMode?: 'all' | 'filtered' };
export const nativeVisible = (item: DeviceCalendar) => item.visible !== false && (item.localOnly || item.syncEvents !== false);
export const sameCalendar = (a: DeviceCalendar, b: DeviceCalendar) => a.id === b.id && a.identity === b.identity;
export const accountKey = (item: DeviceCalendar) => JSON.stringify(item.localOnly ? ['local'] : [item.accountType || '', item.accountName || item.name]);
const baseLabel = (item: DeviceCalendar) => item.localOnly ? item.name : item.accountName && item.accountName !== item.name ? `${item.accountName} · ${item.name}` : item.accountName || item.name;
export function calendarLabel(item: DeviceCalendar, available: DeviceCalendar[] = []) {
  const label = baseLabel(item);
  return available.some(other => other.id !== item.id && baseLabel(other) === label) ? `${label} · ${item.accountType || 'local'} · #${item.id}` : label;
}
export function restoreSelection(value: string): DeviceSelection {
  const stored = JSON.parse(value);
  const items = stored.version === 2 ? stored.calendars : [stored];
  if (!Array.isArray(items) || !items.length || items.length > 100 || items.some(item => !item || !/^\d{1,18}$/.test(item.id) || !/^[a-f0-9]{64}$/.test(item.identity) || typeof item.name !== 'string' || typeof item.timezone !== 'string' || typeof item.writable !== 'boolean') || new Set(items.map(item => item.id)).size !== items.length) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
  const destinationId = stored.version === 2 ? stored.destinationId : items[0].writable ? items[0].id : null;
  if (destinationId !== null && !items.some(item => item.id === destinationId && item.writable)) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
  if (stored.viewMode !== undefined && !['all', 'filtered'].includes(stored.viewMode)) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
  return { version: 2, calendars: items, destinationId, ...(stored.viewMode ? { viewMode: stored.viewMode } : {}) };
}
export function validateSelection(selected: DeviceCalendar[], destinationId: string | null, available: DeviceCalendar[]): DeviceSelection {
  if (!selected.length || selected.length > 100 || new Set(selected.map(item => item.id)).size !== selected.length) throw new Error('DEVICE_CALENDAR_SELECTION_REQUIRED');
  const calendars = selected.map(item => {
    const fresh = available.find(option => sameCalendar(option, item));
    if (!fresh) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    return fresh;
  });
  if (destinationId !== null && !calendars.some(item => item.id === destinationId && item.writable)) throw new Error('DEVICE_CALENDAR_READ_ONLY');
  return { version: 2, calendars, destinationId };
}
/** Bound provider reads independently from backend worker concurrency. */
export async function readCalendars<T>(items: DeviceCalendar[], read: (item: DeviceCalendar) => Promise<T>) {
  const results: ({ calendar: DeviceCalendar; value: T } | { calendar: DeviceCalendar; error: unknown })[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) {
      const index = next++, calendar = items[index];
      try { results[index] = { calendar, value: await read(calendar) }; }
      catch (error) { results[index] = { calendar, error }; }
    }
  }));
  return results;
}
