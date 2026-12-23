import type { CalendarItem, CalendarWrite } from '../services/calendar-api';
import type { DeviceCalendar } from '../services/device-calendar';
import { nextCalendarDate, type CalendarColor } from './calendar-options';

/** One saved copy: provider IDs only, never event text. */
export type EventLink = { calendarId: string; identity: string; eventId: string };
export type LinkedCopy = { calendar: DeviceCalendar; eventId: string };
/** 'failed' was not written and may be tried again. 'skipped' is final: the copy differs, is gone, or cannot be edited. */
export type EditChild = { calendar: DeviceCalendar; eventId: string; state: 'pending' | 'sending' | 'done' | 'failed' | 'unknown' | 'skipped';
  input?: CalendarWrite; error?: string; reminderUnconfirmed?: boolean; kept?: ('color' | 'reminder')[] };
export type EditBatch = { version: 1; id: string; owner: string; createdAt: number; original: string; location: string;
  reminder?: { from: number | null; to: number | null }; color?: string; children: EditChild[] };
export type EditStore = { save(batch: EditBatch): Promise<void> };
export type EditAccess = {
  /** Throws when the account, source, time zone or foreground state changed. */
  guard(): void;
  zone(): string;
  inspect(calendar: DeviceCalendar, eventId: string): Promise<CalendarItem>;
  colors(calendar: DeviceCalendar): Promise<CalendarColor[]>;
  write(input: CalendarWrite): Promise<{ id: string; reminderUnconfirmed?: boolean }>;
  uuid(): string;
};

export const sameLink = (a: EventLink, b: EventLink) => a.calendarId === b.calendarId && a.identity === b.identity && a.eventId === b.eventId;
export const editComplete = (batch: EditBatch) => batch.children.every(child => child.state === 'done' || child.state === 'skipped');

const content = (value: { title: string; date: string; endDate: string; start: string; end: string; allDay: boolean; location: string; recurrence?: CalendarItem['recurrence']; timezone?: string }) => {
  const rule = value.recurrence;
  return JSON.stringify([value.title.trim(), value.date, value.endDate, value.allDay ? '' : value.start, value.allDay ? '' : value.end, value.allDay, value.location.trim(),
    rule ? [rule.frequency, rule.interval, [...(rule.weekdays ?? [])].sort(), rule.monthDay ?? null, rule.ordinal ?? null, rule.weekday ?? null, rule.until ?? null, rule.count ?? null, value.allDay ? 'UTC' : value.timezone ?? null] : null]);
};
/** Everything an edit would overwrite. Notes are excluded because Lens never writes them. */
export const eventContent = (item: CalendarItem) => content({ ...item, endDate: item.allDay ? nextCalendarDate(item.endDate, -1) : item.endDate, location: item.location || '', timezone: item.eventTimezone });

export function newEditBatch(owner: string, input: CalendarWrite, original: CalendarItem, opened: DeviceCalendar, copies: LinkedCopy[], uuid: () => string, rgb?: string): EditBatch {
  // Drop undefined keys now: a repeated request must stay identical to the stored one.
  const first: CalendarWrite = JSON.parse(JSON.stringify(input));
  if (!owner || !first.eventId || !first.etag || first.scope === 'instance' || first.calendarId !== opened.id || first.deviceIdentity !== opened.identity || !copies.length ||
    copies.some(copy => copy.calendar.id === opened.id) || new Set(copies.map(copy => copy.calendar.id)).size !== copies.length) throw new Error('DEVICE_CALENDAR_SELECTION_REQUIRED');
  const reminder = first.reminderMinutes !== undefined && first.reminderMinutes !== original.reminderMinutes ? { from: original.reminderMinutes ?? null, to: first.reminderMinutes } : undefined;
  return { version: 1, id: uuid(), owner, createdAt: Date.now(), original: eventContent(original), location: original.location || '',
    ...(reminder ? { reminder } : {}), ...(first.colorKey && first.colorKey !== original.colorKey && rgb ? { color: rgb.toUpperCase() } : {}),
    children: [{ calendar: { ...opened }, eventId: first.eventId, state: 'pending', input: first },
      ...copies.map(copy => ({ calendar: { ...copy.calendar }, eventId: copy.eventId, state: 'pending' as const }))] };
}

const errorCode = (cause: unknown) => (cause as Error)?.message?.match(/DEVICE_CALENDAR_[A-Z_]+/)?.[0] || 'DEVICE_CALENDAR_UNAVAILABLE';
const uncertain = (code: string) => /UNKNOWN|UNAVAILABLE|OPERATION_CONFLICT/.test(code);
const final = (code: string) => /CONFLICT|REMOVED|READ_ONLY|SOURCE_CHANGED|EDIT_UNSUPPORTED|SCOPE_INVALID/.test(code);

/**
 * Updates the opened event first, then each copy. The exact request is stored before every write, and the
 * native journal answers a repeated request without writing twice, so an interrupted run can be resumed.
 */
export async function runEditBatch(batch: EditBatch, store: EditStore, access: EditAccess, publish: (batch: EditBatch) => void) {
  const save = async () => { await store.save(batch); publish(JSON.parse(JSON.stringify(batch))); };
  const applied = async (child: EditChild) => {
    const input = child.input!;
    if (input.timezone !== access.zone()) return false;
    const item = await access.inspect(child.calendar, child.eventId);
    const wanted = content({ ...input, endDate: input.endDate || input.date, allDay: Boolean(input.allDay), location: input.location ?? batch.location });
    if (eventContent(item) !== wanted || input.colorKey !== undefined && (item.colorKey || null) !== (input.colorKey || null)) return false;
    if (input.reminderMinutes !== undefined && item.reminderMinutes !== input.reminderMinutes) child.reminderUnconfirmed = true;
    return true;
  };
  const send = async (child: EditChild, retry = true): Promise<void> => {
    child.state = 'sending'; delete child.error; await save();
    access.guard();
    try {
      const result = await access.write(child.input!);
      child.state = 'done'; if (result.reminderUnconfirmed) child.reminderUnconfirmed = true;
    } catch (cause) {
      access.guard();
      const code = errorCode(cause);
      if (code === 'DEVICE_CALENDAR_REMINDER_UNSUPPORTED' && child !== batch.children[0] && retry) {
        const { reminderMinutes: _reminder, ...rest } = child.input!;
        child.input = { ...rest, clientRequestId: access.uuid() }; child.kept = [...(child.kept ?? []), 'reminder'];
        return send(child, false);
      }
      child.error = code;
      if (uncertain(code)) { child.state = await applied(child).catch(() => false) ? 'done' : 'unknown'; if (child.state === 'done') delete child.error; }
      else child.state = final(code) ? 'skipped' : 'failed';
    }
    await save();
  };
  /** Reads the copy again and refuses to touch it unless it still equals the event as it was before this edit. */
  const prepare = async (child: EditChild) => {
    const first = batch.children[0].input!, item = await access.inspect(child.calendar, child.eventId);
    if (!item.etag || eventContent(item) !== batch.original) throw new Error('DEVICE_CALENDAR_CONFLICT');
    if (!item.editable) throw new Error(child.calendar.writable ? 'DEVICE_CALENDAR_EDIT_UNSUPPORTED' : 'DEVICE_CALENDAR_READ_ONLY');
    const { colorKey: _color, reminderMinutes: _reminder, originalStartTime: _start, ...shared } = first, kept: ('color' | 'reminder')[] = [];
    let colorKey: string | undefined;
    if (batch.color) {
      colorKey = (await access.colors(child.calendar).catch(() => [])).find(color => color.color.toUpperCase() === batch.color)?.key;
      if (!colorKey) kept.push('color');
    }
    const sameReminder = batch.reminder && item.reminderMinutes === batch.reminder.from;
    if (batch.reminder && !sameReminder) kept.push('reminder');
    child.kept = kept.length ? kept : undefined;
    child.input = { ...shared, ...(colorKey ? { colorKey } : {}), ...(sameReminder ? { reminderMinutes: batch.reminder!.to } : {}), clientRequestId: access.uuid(),
      calendarId: child.calendar.id, deviceIdentity: child.calendar.identity, eventId: child.eventId, etag: item.etag };
  };
  access.guard(); await save();
  for (const [index, child] of batch.children.entries()) {
    if (child.state === 'done' || child.state === 'skipped') continue;
    access.guard();
    if (index && (child.state === 'pending' || child.state === 'failed')) {
      try { await prepare(child); }
      catch (cause) {
        access.guard();
        child.error = errorCode(cause); child.state = final(child.error) ? 'skipped' : 'failed'; await save(); continue;
      }
    }
    await send(child);
    const state: string = child.state;
    if (!index && state !== 'done') {
      // The other calendars follow a confirmed change only.
      if (state === 'skipped') { for (const other of batch.children.slice(1)) other.state = 'skipped'; await save(); }
      return batch;
    }
  }
  return batch;
}
