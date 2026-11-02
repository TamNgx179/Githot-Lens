import type { CalendarDraft } from './calendar-model';
import { wallInstant, zonedParts } from '../../../shared/preferences/timezone';
/** Dates/rules remain in their originating schedule zone; display never owns identity. */
export function projectDraftZone(draft: CalendarDraft, from: string, to: string): CalendarDraft {
  if (draft.allDay || from === to) return { ...draft };
  const start = zonedParts(wallInstant(draft.date, draft.start, from), to);
  const end = zonedParts(wallInstant(draft.endDate || draft.date, draft.end, from), to);
  return { ...draft, date: start.date, start: start.time, endDate: end.date, end: end.time };
}
