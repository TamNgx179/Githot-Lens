import type { CalendarDraft } from './calendar-model';
import type { DeviceCalendar } from '../services/device-calendar';

/** Semantic editor state only: never persist private event text or use display names as identity. */
export function formDraftState(draft: CalendarDraft, targets: Record<string, DeviceCalendar | null>) {
  const rule = draft.recurrence;
  return {
    content: JSON.stringify([
      draft.title, draft.date, draft.endDate ?? draft.date, Boolean(draft.allDay), draft.start, draft.end, draft.location ?? null,
      draft.reminderMinutes === undefined ? 'provider-default' : draft.reminderMinutes,
      rule ? [rule.frequency, rule.interval, [...(rule.weekdays ?? [])].sort(), rule.monthDay, rule.ordinal, rule.weekday, rule.until, rule.count] : null,
      Object.entries(targets).map(([key, item]) => item ? [item.id, item.identity] : ['unselected', key])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ]),
    color: draft.colorKey ?? null,
  };
}

export function formDraftChanged(initial: ReturnType<typeof formDraftState>, current: ReturnType<typeof formDraftState>, manualColor: boolean) {
  return initial.content !== current.content || manualColor && initial.color !== current.color;
}
