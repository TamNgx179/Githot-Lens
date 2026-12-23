import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CalendarService } from '../calendar/calendar.service.js';
import type { ZaloDraft, ZaloLink } from './zalo-bot.store.js';

/** Consent version that names saving straight to Google Calendar. Older links keep getting drafts only. */
export const ZALO_AUTO_SAVE_CONSENT = 2;
export const ZALO_ZONE = 'Asia/Ho_Chi_Minh';
const WAIT_MS = 15_000, STEP_MS = 250;
/** `pending`: accepted but not confirmed by Google yet, so it must not become a draft as well. */
export type SaveResult = 'saved' | 'pending' | 'refused';

/** The bot translates dates as Vietnam time, whatever the time zone of the calendar is. */
export function readyToSave({ draft, warnings = [] }: ZaloDraft, now = new Date()): boolean {
  if (draft.recurrenceNeedsReview || warnings.some(code => code !== 'RECURRENCE_NO_END')) return false;
  if (draft.allDay) return Date.parse(`${draft.date}T23:59:59+07:00`) > +now;
  const end = draft.start && endOf(draft.start, draft.end);
  return !!end && (!!draft.endDate && draft.endDate > draft.date || end > draft.start!) && Date.parse(`${draft.date}T${draft.start}:00+07:00`) > +now;
}
/** One hour when no end was given, as in the app. */
const endOf = (start: string, end?: string) => end ?? (start < '23:00' ? `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}${start.slice(2)}` : null);
/** A stable request id, so repeating the same message work never creates a second event. */
const requestId = (key: string) => { const h = createHash('sha256').update(`zalo:${key}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** Worker only. Uses the same journalled write path as the app; nothing is reported as saved before Google confirms it. */
@Injectable()
export class ZaloCalendarSaver {
  constructor(private readonly calendar: CalendarService) {}

  private async target(userId: string) {
    if (!this.calendar.config.ready()) return null;
    const row = await this.calendar.connections.findOne({ userId, status: 'connected', calendarId: { $exists: true } }).select('calendarId generation').lean();
    return row?.calendarId ? { calendarId: row.calendarId, generation: row.generation } : null;
  }
  private async settle(userId: string, clientRequestId: string, deadline: number) {
    for (;;) {
      const operation = await this.calendar.operation(userId, clientRequestId, ZALO_ZONE);
      if (operation.state === 'done') return { result: 'saved' as const, operation };
      if (operation.state === 'failed' || operation.state === 'paused') return { result: 'refused' as const, operation };
      if (operation.state === 'unknown' || Date.now() >= deadline) return { result: 'pending' as const, operation };
      await new Promise(resolve => setTimeout(resolve, STEP_MS));
    }
  }
  /** Saves in order and shares one waiting time. Rows that are not clear enough, or that Google refuses, are left to the caller. */
  async save(link: ZaloLink, rows: ZaloDraft[], now = new Date()): Promise<Map<string, SaveResult>> {
    const results = new Map<string, SaveResult>(), target = link.consentVersion >= ZALO_AUTO_SAVE_CONSENT && rows.some(row => readyToSave(row, now)) ? await this.target(link._id) : null;
    if (!target) return results;
    const deadline = Date.now() + WAIT_MS;
    for (const row of rows.filter(item => readyToSave(item, now))) {
      const { draft } = row, clientRequestId = requestId(row._id);
      try {
        await this.calendar.write(link._id, { ...target, clientRequestId, confirmed: true, title: draft.title, date: draft.date, start: draft.start ?? '00:00', end: draft.allDay ? '23:59' : endOf(draft.start!, draft.end)!,
          timezone: ZALO_ZONE, ...(draft.endDate ? { endDate: draft.endDate } : {}), ...(draft.allDay ? { allDay: true } : {}), ...(draft.recurrence ? { recurrence: { ...draft.recurrence } } : {}), ...(draft.location ? { location: draft.location } : {}) });
        results.set(row._id, (await this.settle(link._id, clientRequestId, deadline)).result);
      } catch {
        // Only a request that never reached the journal may still become a draft.
        const known = await this.calendar.operation(link._id, clientRequestId).catch(() => null);
        results.set(row._id, known && !['failed', 'paused'].includes(known.state) ? 'pending' : 'refused');
      }
    }
    return results;
  }
  /** Deletes events this message created, but not ones that were edited since. */
  async undo(userId: string, ids: string[]): Promise<{ removed: number; left: number }> {
    const target = await this.target(userId), deadline = Date.now() + WAIT_MS; let removed = 0;
    if (target) for (const id of ids) {
      try {
        const { event } = await this.calendar.operation(userId, requestId(id), ZALO_ZONE);
        if (!event) continue;
        const clientRequestId = requestId(`undo:${id}`);
        await this.calendar.remove(userId, { ...target, clientRequestId, confirmed: true, eventId: event.id, etag: event.etag,
          ...(event.series ? { scope: 'series' as const, originalStartTime: event.startInstant ?? event.date } : {}) });
        if ((await this.settle(userId, clientRequestId, deadline)).result === 'saved') removed++;
      } catch { /* Counted as left; the person can delete it in the app. */ }
    }
    return { removed, left: ids.length - removed };
  }
}
