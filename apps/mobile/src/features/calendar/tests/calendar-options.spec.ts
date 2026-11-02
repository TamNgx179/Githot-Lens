import { normalizeRepeat, repeatRRule, parseRepeat, nextCalendarDate, nextRepeatDate } from '../model/calendar-options';
import { validateDraft } from '../model/calendar-model';
import { parseCalendarDraftRequest } from '../contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const draft = { title: 'Họp nhóm', date: '2026-10-17', start: '09:00', end: '10:00' };
it.each<[string, Record<string, number>, string]>([
  ['2026-10-31', { monthDay: -1 }, 'BYMONTHDAY=-1'],
  ['2026-10-17', { monthDay: 17 }, 'BYMONTHDAY=17'],
  ['2026-10-17', { ordinal: 3, weekday: 6 }, 'BYDAY=3SA'],
  ['2028-02-29', { ordinal: -1, weekday: 2 }, 'BYDAY=-1TU'],
  ['2026-03-31', { ordinal: 5, weekday: 2 }, 'BYDAY=5TU'],
])('roundtrips monthly pattern anchored at %s', (date, pattern, encoded) => {
  const rule = normalizeRepeat({ frequency: 'monthly', interval: 1, ...pattern, count: 3 }, date)!;
  expect(repeatRRule(rule)).toContain(encoded); expect(parseRepeat(['RRULE:' + repeatRRule(rule)], date)).toEqual(rule);
});
it.each([
  { monthDay: 0 }, { monthDay: 32 }, { monthDay: -2 }, { monthDay: '17' }, { monthDay: -1 },
  { ordinal: 0, weekday: 6 }, { ordinal: 6, weekday: 6 }, { ordinal: 3, weekday: 8 }, { ordinal: 3, weekday: 5 },
  { ordinal: 2, weekday: 6 }, { ordinal: 3 }, { weekday: 6 }, { monthDay: 17, ordinal: 3, weekday: 6 },
])('rejects incompatible monthly pattern %#', pattern => {
  expect(() => normalizeRepeat({ frequency: 'monthly', interval: 1, ...pattern }, draft.date)).toThrow();
});
it('finds matching dates without silently applying off-pattern starts or crossing the date limit', () => {
  expect(nextRepeatDate({ frequency: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] }, '2026-10-17')).toBe('2026-10-19');
  expect(nextRepeatDate({ frequency: 'weekly', interval: 1, weekdays: [6, 7] }, '2026-10-19')).toBe('2026-10-24');
  expect(nextRepeatDate({ frequency: 'monthly', interval: 1, monthDay: -1 }, '2028-02-17')).toBe('2028-02-29');
  expect(nextRepeatDate({ frequency: 'monthly', interval: 1, monthDay: 31 }, '2026-02-17')).toBe('2026-03-31');
  expect(nextRepeatDate({ frequency: 'weekly', interval: 1, weekdays: [6, 7] }, '2100-12-31')).toBeNull();
  expect(parseRepeat(['RRULE:FREQ=WEEKLY'], draft.date)?.weekdays).toEqual([6]);
});
it('does not accept monthly selectors outside monthly rules or mismatched external DTSTART', () => {
  expect(() => normalizeRepeat({ frequency: 'daily', interval: 1, monthDay: 17 }, draft.date)).toThrow();
  expect(parseRepeat(['RRULE:FREQ=MONTHLY;BYMONTHDAY=-1'], draft.date)).toBeUndefined();
  expect(parseRepeat(['RRULE:FREQ=MONTHLY;BYDAY=3SA;BYMONTHDAY=17'], draft.date)).toBeUndefined();
});
it('validates full-day date spans without requiring fake times, including last-day boundary', () => {
  expect(validateDraft({ ...draft, allDay: true, start: '', end: '', endDate: '2026-10-19' })).toEqual({});
  expect(nextCalendarDate('2100-12-31')).toBe('2101-01-01');
  expect(nextCalendarDate('2028-02-28')).toBe('2028-02-29');
  expect(nextCalendarDate('2026-10-20', -1)).toBe('2026-10-19');
  expect(validateDraft({ ...draft, allDay: true, endDate: '2026-10-16' })).toHaveProperty('endDate');
});
it('permits overnight and overlapping independent drafts but not a zero-duration timed event', () => {
  expect(validateDraft({ ...draft, start: '23:00', end: '01:00', endDate: '2026-10-18' })).toEqual({});
  expect(validateDraft({ ...draft })).toEqual({}); expect(validateDraft({ ...draft })).toEqual({});
  expect(validateDraft({ ...draft, end: '09:00' })).toEqual({ end: 'order' });
});
it.each(['daily', 'monthly', 'yearly'])('serializes bounded %s rules without expanding nonexistent calendar days', frequency => {
  const rule = normalizeRepeat({ frequency, interval: 2, count: 3 }, '2028-02-29')!;
  expect(repeatRRule(rule)).toBe(`FREQ=${frequency.toUpperCase()};INTERVAL=2;WKST=MO;COUNT=3`);
  expect(parseRepeat(['RRULE:' + repeatRRule(rule)], '2028-02-29')).toEqual(rule);
});
it('normalizes weekly day ordering without mutating callers and supports date endings', () => {
  const days = [7, 6, 1]; const value = normalizeRepeat({ frequency: 'weekly', interval: 2, weekdays: days, until: '2026-12-31' }, draft.date)!;
  expect(value.weekdays).toEqual([1, 6, 7]); expect(days).toEqual([7, 6, 1]);
  expect(repeatRRule(value)).toContain('BYDAY=MO,SA,SU;UNTIL=20261231');
});
it.each([
  'RRULE:FREQ=DAILY', { frequency: 'hourly', interval: 1 }, { frequency: 'daily', interval: 0 }, { frequency: 'daily', interval: 100 },
  { frequency: 'daily', interval: 1.5 }, { frequency: 'daily', interval: 1, count: 0 }, { frequency: 'daily', interval: 1, count: 1000 },
  { frequency: 'daily', interval: 1, count: 2, until: '2026-12-31' }, { frequency: 'daily', interval: 1, until: '2026-10-16' },
  { frequency: 'daily', interval: 1, until: '2026-02-30' }, { frequency: 'weekly', interval: 1, weekdays: [] },
  { frequency: 'weekly', interval: 1, weekdays: [1] }, { frequency: 'weekly', interval: 1, weekdays: [6, 6] },
  { frequency: 'weekly', interval: 1, weekdays: [6, 8] }, { frequency: 'monthly', interval: 1, weekdays: [6] },
  { frequency: 'daily', interval: 1, raw: 'RRULE:FREQ=SECONDLY' },
])('rejects invalid or injected recurrence %#', rule => expect(() => normalizeRepeat(rule, draft.date)).toThrow('CALENDAR_REPEAT_INVALID'));
it('preserves timezone when converting UTC UNTIL back to its inclusive local date', () => {
  expect(parseRepeat(['RRULE:FREQ=DAILY;UNTIL=20261019T065959Z'], '2026-10-17', 'America/Los_Angeles')?.until).toBe('2026-10-18');
});
it.each([['RRULE:FREQ=MONTHLY;BYSETPOS=-1'], ['RRULE:FREQ=DAILY', 'EXDATE:20261018'], ['RRULE:FREQ=DAILY;FREQ=WEEKLY']].map(lines => [lines]))('does not simplify complex external recurrence %j', lines => expect(parseRepeat(lines, draft.date)).toBeUndefined());
it('keeps v1 strict and accepts an immutable explicit v2 review without provider authorization', () => {
  const id = 'ec178889-53c2-4d51-b2e1-38a5a5556789';
  expect(() => parseCalendarDraftRequest({ version: 1, requestId: id, draft: { ...draft, allDay: true } })).toThrow();
  const recurrence = { frequency: 'weekly', interval: 1, weekdays: [6] };
  const review = parseCalendarDraftRequest({ version: 2, requestId: id, draft: { ...draft, allDay: true, endDate: draft.date, recurrence, colorKey: '4' } });
  recurrence.weekdays.push(7); expect(review.draft.recurrence?.weekdays).toEqual([6]);
  expect(Object.isFrozen(review.draft.recurrence?.weekdays)).toBe(true); expect(Object.isFrozen(review.draft.recurrence)).toBe(true);
});
it('native adapter uses account keys, UTC all-day, duration and atomic exception compare instead of sync impersonation', () => {
  const source = readFileSync(join(process.cwd(), 'modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/DeviceEventOptions.kt'), 'utf8');
  expect(source).toContain('CalendarContract.Colors.TYPE_EVENT'); expect(source).toContain('values.put("eventColor_index", color)');
  expect(source).not.toContain('values.put("eventColor",'); expect(source).not.toContain('CALLER_IS_SYNCADAPTER');
  expect(source).toContain('values.putNull("dtend")'); expect(source).toContain('if (allDay) "UTC" else zone');
  expect(source).toContain('newAssertQuery'); expect(source).toContain('withExpectedCount(1)'); expect(source).toContain('CONTENT_EXCEPTION_URI');
  expect(source).not.toContain('java.time'); // API24 compatible without unconfigured desugaring.
  expect(source).toContain('values.remove("dtend")');
  expect(source).not.toContain('values.put("originalAllDay"');
  expect(source).toContain('confirmedEnd == desiredEnd');
  expect(source.indexOf('prefs.getString(key, null)')).toBeLessThan(source.indexOf('val existing = event?.let'));
  expect(source).toContain('DEVICE_CALENDAR_COLOR_RESET_UNSUPPORTED');
});
it('projects colors from the validated account palette for both occurrences and inspected master without raw color writes', () => {
  const source = readFileSync(join(process.cwd(), 'modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/DeviceEventOptions.kt'), 'utf8');
  expect(source).toContain('DeviceEventColors.resolve(row["eventColor_index"], row["eventColor"], palette)');
  expect(source).toContain('item(found, selected, begin, end, eventPalette(id, identity), viewZone = viewZone)');
  expect(source).toContain('val palette = eventPalette(id, identity)');
  expect(source).toContain('cursor.getLong(2), palette, anchor, zone)');
  expect(source).toContain('source(id, identity); emptyMap()');
  expect(source).not.toContain('values.put("eventColor",');
});
