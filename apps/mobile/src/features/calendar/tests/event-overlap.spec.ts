import { draftOverlaps } from '../model/event-overlap';
import type { CalendarDraft } from '../model/calendar-model';
import type { CalendarItem } from '../services/calendar-api';
const draft: CalendarDraft = { title: 'New', date: '2026-12-16', start: '09:00', end: '10:00' };
const event = (id: string, change: Partial<CalendarItem> = {}): CalendarItem => ({ id, title: 'Existing', date: draft.date, endDate: draft.date, start: '09:30', end: '10:30', allDay: false, editable: true, location: '', note: '', ...change });
it('compares strict half-open intervals without calling touching endpoints conflicts', () => {
  expect(draftOverlaps(draft, [event('same'), event('before', { start: '08:00', end: '09:00' }), event('after', { start: '10:00', end: '11:00' })], 'UTC').items.map(x => x.id)).toEqual(['same']);
});
it('excludes only exact edited identity and retains same-time copies in other calendars', () => {
  const self = event('calendar-a:7');
  expect(draftOverlaps(draft, [self, event('calendar-b:7')], 'UTC', self).items.map(x => x.id)).toEqual(['calendar-b:7']);
});
it('excludes loaded occurrences of the master being edited without excluding another series', () => {
  expect(draftOverlaps(draft, [event('instance', { recurringEventId: 'master' }), event('other', { recurringEventId: 'different' })], 'UTC', event('master', { series: true })).items.map(x => x.id)).toEqual(['other']);
});
it('excludes native master occurrences only in their original provider calendar', () => {
  const origin = { id: '42', identity: 'a' } as any, other = { id: '43', identity: 'b' } as any;
  expect(draftOverlaps(draft, [event('occurrence', { recurringEventId: '7', deviceCalendar: origin }), event('other', { recurringEventId: '7', deviceCalendar: other })], 'UTC', event('42:7', { nativeId: '7', series: true, deviceCalendar: origin })).items.map(x => x.id)).toEqual(['other']);
});
it.each([['2026-12-31', '2027-01-01'], ['2028-02-29', '2028-03-01']])('supports overnight boundary %s', (date, next) => {
  expect(draftOverlaps({ ...draft, date, endDate: next, start: '23:00', end: '01:00' }, [event('night', { date: next, endDate: next, start: '00:30', end: '02:00' })], 'UTC').items).toHaveLength(1);
});
it('converts inclusive all-day draft end to exclusive source date and does not include following day', () => {
  expect(draftOverlaps({ ...draft, allDay: true }, [event('today'), event('tomorrow', { date: '2026-12-17', endDate: '2026-12-17' })], 'UTC').items.map(x => x.id)).toEqual(['today']);
  expect(draftOverlaps(draft, [event('ended', { date: '2026-12-15', endDate: draft.date, allDay: true })], 'UTC').items).toEqual([]);
});
it.each([['2026-03-08', '02:30'], ['2026-11-01', '01:30']])('does not guess DST gap or repeated wall time: %s', (date, start) => {
  expect(draftOverlaps({ ...draft, date, start, end: '04:00' }, [event('1', { date, endDate: date })], 'America/New_York')).toEqual({ invalid: true, items: [] });
});
it('compares explicit source instants in the app zone and ignores malformed intervals', () => {
  expect(draftOverlaps(draft, [event('offset', { startInstant: '2026-12-16T02:30:00Z', endInstant: '2026-12-16T03:30:00Z' }), event('bad', { startInstant: 'invalid' })], 'Asia/Ho_Chi_Minh').items.map(x => x.id)).toEqual(['offset']);
});
it('rejects incomplete or reversed draft interval and never mutates events', () => {
  const original = event('1');
  expect(draftOverlaps({ ...draft, start: '' }, [original], 'UTC').invalid).toBe(true);
  expect(draftOverlaps({ ...draft, end: '08:00' }, [original], 'UTC').invalid).toBe(true);
  draftOverlaps(draft, [original], 'UTC'); expect(original.title).toBe('Existing');
});
