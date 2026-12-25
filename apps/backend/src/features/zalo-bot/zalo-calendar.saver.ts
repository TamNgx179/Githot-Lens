import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CalendarService, wallTime } from '../calendar/calendar.service.js';
import type { ZaloDraft, ZaloDraftContent } from './zalo-bot.store.js';

/** The bot reads and shows dates as Vietnam time, whatever the time zone of the calendar is. */
export const ZALO_ZONE = 'Asia/Ho_Chi_Minh';
const WAIT_MS = 15_000, STEP_MS = 250;
/** The overlap check is a hint, so it may not hold up the question for long or use much Google quota. */
const CLASH_WAIT_MS = 4_000, CLASH_ROWS = 5;
export type Clash = { start: Date; end: Date };
/** `pending`: accepted but not confirmed by Google yet, so it must not become a draft as well. */
export type SaveResult = 'saved' | 'pending' | 'refused';
/** `none`: no Google Calendar in use, so the phone may save it. `paused`: Google needs attention in the app first. */
export type SaveTarget = { state: 'ready'; calendarId: string; generation: number } | { state: 'none' | 'paused' };

/** Nothing is left to guess. The person has already confirmed the exact values. */
export function complete(draft: ZaloDraftContent): boolean {
  if (draft.recurrenceNeedsReview) return false;
  return draft.allDay === true || !!draft.start && !!draft.end && (!!draft.endDate && draft.endDate > draft.date || draft.end > draft.start);
}
/** One hour when no end was given, as in the app. Filled in before asking, so the person confirms what is saved. */
export function withEnd(draft: ZaloDraftContent): ZaloDraftContent {
  if (draft.allDay || !draft.start || draft.end || draft.start >= '23:00' || draft.endDate && draft.endDate > draft.date) return draft;
  return { ...draft, end: `${String(Number(draft.start.slice(0, 2)) + 1).padStart(2, '0')}${draft.start.slice(2)}` };
}
/** A stable request id, so repeating the same confirmation never creates a second event. */
const requestId = (key: string) => { const h = createHash('sha256').update(`zalo:${key}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** Worker only. Uses the same journalled write path as the app; nothing is reported as saved before Google confirms it. */
@Injectable()
export class ZaloCalendarSaver {
  constructor(private readonly calendar: CalendarService) {}

  async target(userId: string): Promise<SaveTarget> {
    if (!this.calendar.config.ready()) return { state: 'none' };
    const row = await this.calendar.connections.findOne({ userId, status: { $ne: 'disconnected' } }).select('calendarId generation status').lean();
    if (!row) return { state: 'none' };
    return row.status === 'connected' && row.calendarId ? { state: 'ready', calendarId: row.calendarId, generation: row.generation } : { state: 'paused' };
  }
  /** Times already taken at the hour of each waiting schedule. Event names are not read, so they never reach Zalo. Unknown (slow or failing Google) looks like none. */
  async clashes(userId: string, target: SaveTarget, rows: ZaloDraft[]): Promise<Map<string, Clash[]>> {
    const found = new Map<string, Clash[]>(); let timer: NodeJS.Timeout | undefined;
    if (target.state !== 'ready') return found;
    const timed = rows.filter(({ draft }) => !draft.allDay && draft.start && draft.end && complete(draft)).slice(-CLASH_ROWS);
    const read = Promise.all(timed.map(async ({ _id, draft }) => {
      const events = await this.calendar.taken(userId, new Date(wallTime(draft.date, draft.start!, ZALO_ZONE)), new Date(wallTime(draft.endDate ?? draft.date, draft.end!, ZALO_ZONE)));
      if (events.length) found.set(_id, events);
    })).catch(() => undefined);
    await Promise.race([read, new Promise<void>(resolve => { timer = setTimeout(resolve, CLASH_WAIT_MS); })]);
    clearTimeout(timer);
    return new Map(found);
  }
  private async settle(userId: string, clientRequestId: string, deadline: number): Promise<SaveResult> {
    for (;;) {
      const { state } = await this.calendar.operation(userId, clientRequestId, ZALO_ZONE);
      if (state === 'done') return 'saved';
      if (state === 'failed' || state === 'paused') return 'refused';
      if (state === 'unknown' || Date.now() >= deadline) return 'pending';
      await new Promise(resolve => setTimeout(resolve, STEP_MS));
    }
  }
  /** Saves confirmed, complete rows in order; they share one waiting time. */
  async save(userId: string, target: SaveTarget, rows: ZaloDraft[]): Promise<Map<string, SaveResult>> {
    const results = new Map<string, SaveResult>(), deadline = Date.now() + WAIT_MS;
    if (target.state !== 'ready') return results;
    for (const { _id, draft } of rows) {
      const clientRequestId = requestId(_id);
      try {
        await this.calendar.write(userId, { calendarId: target.calendarId, generation: target.generation, clientRequestId, confirmed: true, title: draft.title, date: draft.date, start: draft.start ?? '00:00', end: draft.end ?? '23:59',
          timezone: ZALO_ZONE, ...(draft.endDate ? { endDate: draft.endDate } : {}), ...(draft.allDay ? { allDay: true } : {}), ...(draft.recurrence ? { recurrence: { ...draft.recurrence } } : {}), ...(draft.location ? { location: draft.location } : {}) });
        results.set(_id, await this.settle(userId, clientRequestId, deadline));
      } catch {
        // Only a request that never reached the journal may still become a draft.
        const known = await this.calendar.operation(userId, clientRequestId).catch(() => null);
        results.set(_id, known && !['failed', 'paused'].includes(known.state) ? 'pending' : 'refused');
      }
    }
    return results;
  }
  /** Deletes events created by the last confirmation, but not ones that were edited since. */
  async undo(userId: string, ids: string[]): Promise<{ removed: number; left: number }> {
    const target = await this.target(userId), deadline = Date.now() + WAIT_MS; let removed = 0;
    if (target.state === 'ready') for (const id of ids) {
      try {
        const { event } = await this.calendar.operation(userId, requestId(id), ZALO_ZONE);
        if (!event) continue;
        const clientRequestId = requestId(`undo:${id}`);
        await this.calendar.remove(userId, { calendarId: target.calendarId, generation: target.generation, clientRequestId, confirmed: true, eventId: event.id, etag: event.etag,
          ...(event.series ? { scope: 'series' as const, originalStartTime: event.startInstant ?? event.date } : {}) });
        if (await this.settle(userId, clientRequestId, deadline) === 'saved') removed++;
      } catch { /* Counted as left; the person can delete it in the app. */ }
    }
    return { removed, left: ids.length - removed };
  }
}
