import { describe, it, expect } from '@jest/globals';
import { normalizeRepeat, repeatRRule, parseRepeat, nextCalendarDate } from '../src/features/calendar/calendar-options.js';
import { toCalendarView } from '../src/features/calendar/calendar.service.js';
describe('Calendar event options pure contracts', () => {
  it.each<[string, Record<string, number>, string]>([
    ['2026-10-31', { monthDay: -1 }, 'BYMONTHDAY=-1'],
    ['2026-10-17', { monthDay: 17 }, 'BYMONTHDAY=17'],
    ['2026-10-17', { ordinal: 3, weekday: 6 }, 'BYDAY=3SA'],
    ['2028-02-29', { ordinal: -1, weekday: 2 }, 'BYDAY=-1TU'],
  ])('roundtrips supported monthly selector at %s', (date, selector, encoded) => {
    const rule = normalizeRepeat({ frequency: 'monthly', interval: 1, ...selector, count: 3 }, date)!;
    expect(repeatRRule(rule)).toContain(encoded); expect(parseRepeat(['RRULE:' + repeatRRule(rule)], date)).toEqual(rule);
  });
  it.each([
    { monthDay: -1 }, { monthDay: 0 }, { monthDay: 32 }, { monthDay: 17, ordinal: 3, weekday: 6 },
    { ordinal: 6, weekday: 6 }, { ordinal: 2, weekday: 6 }, { ordinal: 3, weekday: 5 }, { weekday: 6 },
  ])('rejects unsafe monthly selector %#', selector => expect(() => normalizeRepeat({ frequency: 'monthly', interval: 1, ...selector }, '2026-10-17')).toThrow());
  it('uses exclusive all-day end dates without fake end times', () => {
    expect(nextCalendarDate('2026-12-31')).toBe('2027-01-01');
    const view = toCalendarView({ id: 'a', start: { date: '2026-10-17' }, end: { date: '2026-10-20' } }, 'Asia/Ho_Chi_Minh');
    expect(view).toMatchObject({ allDay: true, date: '2026-10-17', endDate: '2026-10-20', start: '', end: '', editable: true });
  });
  it.each(['daily', 'monthly', 'yearly'])('creates one bounded %s rule without clamping nonexistent dates', frequency => {
    const rule = normalizeRepeat({ frequency, interval: 1, count: 3 }, '2028-02-29')!;
    expect(parseRepeat(['RRULE:' + repeatRRule(rule)], '2028-02-29')).toEqual(rule);
  });
  it.each([0, 100, 1.5, '1', null])('rejects invalid interval %j', interval => expect(() => normalizeRepeat({ frequency: 'daily', interval }, '2026-10-17')).toThrow());
  it('converts UNTIL to the actual series timezone rather than using the UTC calendar date', () => {
    expect(parseRepeat(['RRULE:FREQ=DAILY;UNTIL=20261019T065959Z'], '2026-10-17', 'America/Los_Angeles')?.until).toBe('2026-10-18');
  });
  it('keeps unknown rules and incompatible series timezones read-only, preserving source labels', () => {
    const event = { id: 'r', eventLabelId: 'source-label', recurrence: ['RRULE:FREQ=MONTHLY;BYSETPOS=-1'], start: { date: '2026-10-17' }, end: { date: '2026-10-18' } };
    expect(toCalendarView(event, 'UTC')).toMatchObject({ editable: false, colorEditable: false, series: true });
    expect(toCalendarView({ ...event, recurrence: ['RRULE:FREQ=DAILY'], start: { dateTime: '2026-10-17T09:00:00+07:00', timeZone: 'Asia/Ho_Chi_Minh' }, end: { dateTime: '2026-10-17T10:00:00+07:00' } }, 'UTC')).toMatchObject({ editable: true, start: '02:00', eventTimezone: 'Asia/Ho_Chi_Minh' });
  });
  it('retains original occurrence identity for scoped writes', () => {
    expect(toCalendarView({ id: 'instance', recurringEventId: 'master', originalStartTime: { date: '2026-10-17' }, start: { date: '2026-10-18' }, end: { date: '2026-10-19' } }, 'UTC')).toMatchObject({ recurringEventId: 'master', originalStartTime: '2026-10-17', date: '2026-10-18' });
  });
});
