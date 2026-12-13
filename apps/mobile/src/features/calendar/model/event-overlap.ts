import type { CalendarDraft } from './calendar-model';
import { shiftDate, validateDraft } from './calendar-model';
import type { CalendarItem } from '../services/calendar-api';
import { wallInstant } from '../../../shared/preferences/timezone';
import { eventBounds, intersectsDates } from './agenda-query';

/** Advisory over a bounded snapshot. Absence of a match never proves availability. */
export function draftOverlaps(draft: CalendarDraft, events: CalendarItem[], timezone: string, editing?: CalendarItem | null) {
  if (Object.keys(validateDraft({ ...draft, title: draft.title || 'draft', recurrence: undefined })).length) return { invalid: true, items: [] as CalendarItem[] };
  let start: string, end: string, startMs = 0, endMs = 0;
  try {
    start = `${draft.date}T${draft.allDay ? '00:00' : draft.start}`;
    end = `${draft.allDay ? shiftDate(draft.endDate || draft.date, 1) : draft.endDate || draft.date}T${draft.allDay ? '00:00' : draft.end}`;
    if (!draft.allDay) {
      startMs = Date.parse(wallInstant(draft.date, draft.start, timezone));
      endMs = Date.parse(wallInstant(draft.endDate || draft.date, draft.end, timezone));
    }
  } catch { return { invalid: true, items: [] as CalendarItem[] }; }
  const items = events.filter(event => {
    const sameOrigin = !editing?.deviceCalendar || event.deviceCalendar?.id === editing.deviceCalendar.id && event.deviceCalendar?.identity === editing.deviceCalendar.identity;
    if (editing && sameOrigin && (event.id === editing.id || editing.series && event.recurringEventId === (editing.nativeId || editing.id))) return false;
    if (!intersectsDates(event, draft.date, shiftDate(draft.endDate || draft.date, 1))) return false;
    if (draft.allDay || event.allDay) {
      const bounds = eventBounds(event);
      return start < bounds.end && end > bounds.start;
    }
    const bounds = eventBounds(event);
    if (!event.startInstant && !event.endInstant && (start >= bounds.end || end <= bounds.start)) return false;
    try {
      const a = Date.parse(event.startInstant || wallInstant(event.date, event.start, timezone));
      const b = Date.parse(event.endInstant || wallInstant(event.endDate, event.end, timezone));
      return Number.isFinite(a) && Number.isFinite(b) && a < b && startMs < b && endMs > a;
    } catch { return false; }
  }).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  return { invalid: false, items };
}
