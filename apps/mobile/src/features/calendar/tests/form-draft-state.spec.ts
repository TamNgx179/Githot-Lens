import { formDraftChanged, formDraftState } from '../model/form-draft-state';
import type { CalendarDraft } from '../model/calendar-model';
import type { DeviceCalendar } from '../services/device-calendar';

const draft: CalendarDraft = { title: 'Họp nhóm', date: '2026-12-18', start: '09:00', end: '10:00' };
const target = { id: '7', identity: 'provider:7', name: 'Work', writable: true } as DeviceCalendar;
const initial = formDraftState(draft, { oldMetadataKey: target });

it('ignores passive default color and refreshed account labels while comparing actual destination identities', () => {
  const refreshed = formDraftState({ ...draft, colorKey: 'blue', endDate: draft.date, allDay: false }, { newMetadataKey: { ...target, name: 'Renamed' } });
  expect(formDraftChanged(initial, refreshed, false)).toBe(false);
  expect(formDraftChanged(initial, refreshed, true)).toBe(true);
  expect(formDraftChanged(initial, formDraftState(draft, { key: { ...target, identity: 'different' } }), false)).toBe(true);
});

it.each<Partial<CalendarDraft>>([
  { title: 'Họp khác' }, { date: '2026-12-19' }, { endDate: '2026-12-20' }, { start: '08:30' }, { end: '11:00' },
  { allDay: true }, { reminderMinutes: 15 }, { reminderMinutes: null }, { recurrence: { frequency: 'daily', interval: 1 } },
])('recognizes user changes without trimming away actual input: %j', change => {
  expect(formDraftChanged(initial, formDraftState({ ...draft, ...change }, { key: target }), false)).toBe(true);
  expect(formDraftChanged(initial, formDraftState(draft, { key: target }), false)).toBe(false);
});

it('compares recurrence days and selected destinations independent of object insertion order', () => {
  const other = { ...target, id: '8', identity: 'provider:8' };
  const a = formDraftState({ ...draft, recurrence: { frequency: 'weekly', interval: 1, weekdays: [5, 1] } }, { a: target, b: other });
  const b = formDraftState({ ...draft, recurrence: { weekdays: [1, 5], interval: 1, frequency: 'weekly' } }, { b: other, a: target });
  expect(formDraftChanged(a, b, true)).toBe(false);
  expect(formDraftChanged(a, formDraftState(draft, { a: null, b: other }), false)).toBe(true);
});
