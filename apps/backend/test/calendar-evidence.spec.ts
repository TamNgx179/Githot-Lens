import { describe, expect, it } from '@jest/globals';
import { cleanLocation, groundPlace, groundRepeat, locateQuote, mentionsRepeat, occurrenceEndDate, scheduleWarnings } from '../src/features/calendar/calendar-evidence.js';

const reference = '2026-08-20T02:00:00.000Z';
const draft = (patch = {}) => ({ date: '2026-12-25', endDate: '2026-12-25', start: '09:30', end: null, allDay: false, ...patch });
const warn = (quote: string, patch = {}, context = quote) => scheduleWarnings(draft(patch), quote, context, reference);

describe('locates quotes in the original page', () => {
  const page = '📚 Họp nhóm\nphòng  B2.\nHọp nhóm tuần sau.';
  it('corrects missing and wrong offsets, and chooses the nearest repeated passage', () => {
    expect(locateQuote(page, 'phòng  B2')).toEqual({ start: 12, end: 21, quote: 'phòng  B2' });
    expect(locateQuote(page, 'Họp nhóm', 999)).toMatchObject({ start: page.lastIndexOf('Họp') });
    expect(locateQuote(page, 'Họp nhóm', 2)).toMatchObject({ start: 3 });
    expect(locateQuote(page, 'Họp nhóm')).toMatchObject({ start: 3 });
  });
  it.each([
    ['NFD page', page.normalize('NFD'), 'Họp nhóm phòng B2.'], ['NFD quote', page, 'Họp nhóm phòng B2.'.normalize('NFD')], ['NBSP', page.replace('  ', '\u00a0'), 'phòng B2'],
  ])('matches %s and returns the exact original slice', (_name, text, quote) => {
    const found = locateQuote(text, quote)!;
    expect(text.slice(found.start, found.end)).toBe(found.quote);
    expect(found.quote.normalize('NFC').replace(/\s+/g, ' ')).toBe(quote.normalize('NFC'));
    expect(locateQuote(text, found.quote, found.start)).toEqual(found);
  });
  it.each(['Họp lớp', 'họp nhóm', 'Hop nhom', '   ', ''])('refuses an invented or altered quote %j', quote => expect(locateQuote(page, quote)).toBeNull());
  it('never matches half of a combined character', () => expect(locateQuote('e\u0301'.normalize('NFD') + 'x', 'e\u0301x'.slice(0, 1) + ' x')).toBeNull());
});

describe('date and time warnings', () => {
  it.each(['25/12/2026 9h30', '25-12 lúc 9:30', 'ngày 25 tháng 12, 9 giờ 30', '25.12.2026 9 giờ rưỡi', '2026-12-25 09:30', 'December 25, 2026 at 9:30am', '25th of December 9.30 am',
    'từ ngày 24 đến 25 tháng 12 lúc 9h30', '24/12-25/12 09:30', 'ngay 25 thang 12 9h30 sang', 'thứ Sáu 25/12 10 giờ kém 30'])('accepts %s', quote => expect(warn(quote)).toEqual([]));
  it.each(['thứ Sáu tới 9h30', 'ngày mai 9h30', 'ngay mai luc 9h30', 'chiều mai 9h30', 'thu 6 9h30', 'next Friday 9:30', 'tomorrow 9:30', 'tuần sau 9h30', 'Đăng ngày 20/12. Họp ngày mai 9h30'])(
    'raises no false alarm for relative date %s', quote => expect(warn(quote)).toEqual([]));
  it.each(['24/12/2026 9h30', 'ngày 24 tháng 12 9h30', 'thứ Năm 24/12/2026 9h30', '25/12/2025 9h30', 'Họp 9h30'])('warns when the date differs: %s', quote => expect(warn(quote)).toEqual(['DATE_NOT_IN_SOURCE']));
  it('accepts a correctly inferred year but not a distant one', () => {
    expect(warn('Họp 25/12 9h30')).toEqual([]);
    expect(warn('Họp 05/01 9h30', { date: '2027-01-05', endDate: '2027-01-05' })).toEqual([]);
    expect(warn('Họp 25/12 9h30', { date: '2031-12-25', endDate: '2031-12-25' })).toEqual(['DATE_NOT_IN_SOURCE']);
    expect(warn('Họp 25/12 9h30', { date: '2031-12-25', endDate: '2031-12-25' }, 'Kế hoạch 2031\nHọp 25/12 9h30')).toEqual([]);
  });
  it.each([['3pm', '15:00'], ['3 giờ chiều', '15:00'], ['3 giờ', '15:00'], ['15h', '15:00'], ['9 giờ', '09:00'], ['7h tối', '19:00'], ['12am', '00:00'], ['noon', '12:00'], ['9h 20 người', '09:00']])(
    'reads %s as %s', (time, start) => expect(warn(`25/12 ${time}`, { start })).toEqual([]));
  it.each([['3pm', '03:00'], ['9h30', '09:00'], ['7h tối', '07:00'], ['', '08:00']])('warns when %j does not state %s', (time, start) => expect(warn(`25/12 ${time}`, { start })).toEqual(['TIME_NOT_IN_SOURCE']));
  it('reads the shared month of a day range', () => {
    expect(warn('24-26/12 9h30', { date: '2026-12-24', endDate: '2026-12-26' })).toEqual([]);
    expect(warn('24-26/12 9h30', { date: '2026-12-24', endDate: '2026-12-27' })).toEqual(['DATE_NOT_IN_SOURCE']);
  });
  it('checks ranges, durations and overnight ends', () => {
    expect(warn('25/12 7h toi 9h', { start: '07:00', end: '09:00' })).toEqual([]);
    expect(warn('25/12 7-9pm', { start: '19:00', end: '21:00' })).toEqual([]);
    expect(warn('25/12 9h30 trong 90 phút', { end: '11:00' })).toEqual([]);
    expect(warn('25/12 9h30', { end: '11:00' })).toEqual(['TIME_NOT_IN_SOURCE']);
    expect(warn('25/12 22h-2h', { start: '22:00', end: '02:00', endDate: '2026-12-26' })).toEqual([]);
    expect(warn('25/12 cả ngày', { start: null, allDay: true })).toEqual([]);
  });
});

describe('stated repetition only', () => {
  const rule = (value: unknown, date: string, text: string) => groundRepeat(value, date, text, reference);
  const weekly = (weekdays: number[], extra = {}) => ({ frequency: 'weekly', interval: 1, weekdays, ...extra });
  it.each([
    ['thứ Ba hằng tuần 13:30–16:30 từ 08/09 đến 15/12', '2026-09-08', weekly([2], { until: '2026-12-15' })],
    ['thu Ba hang tuan 13:30 den 16:30 phong B2-305 tu 08/09/2026 den 15/12/2026', '2026-09-08', weekly([2], { until: '2026-12-15' })],
    ['T2-T4-T6 7h từ 07/09', '2026-09-07', weekly([1, 3, 5])], ['thứ 2, 4, 6 lúc 7h', '2026-09-07', weekly([1, 3, 5])],
    ['every Tuesday at 9am for 10 weeks', '2026-09-08', weekly([2], { count: 10 })], ['từ thứ 2 đến thứ 6 hằng tuần', '2026-09-07', weekly([1, 2, 3, 4, 5])],
    ['Chủ nhật hàng tuần', '2026-09-06', weekly([7])], ['thứ Ba cách tuần', '2026-09-08', { ...weekly([2]), interval: 2 }],
    ['mỗi ngày 6h', '2026-09-08', { frequency: 'daily', interval: 1 }], ['moi ngay 6h', '2026-09-08', { frequency: 'daily', interval: 1 }],
    ['hằng tháng ngày 5', '2026-09-05', { frequency: 'monthly', interval: 1, monthDay: 5 }], ['cuối tháng hằng tháng', '2026-09-30', { frequency: 'monthly', interval: 1, monthDay: -1 }],
    ['hằng năm 20/11', '2026-11-20', { frequency: 'yearly', interval: 1 }], ['thứ Ba hằng tuần đến hết tháng 12', '2026-09-08', weekly([2], { until: '2026-12-31' })],
  ])('keeps %s', (text, date, value) => expect(rule(value, date, text)).toEqual({ stated: true, recurrence: value }));
  it.each(['Họp thứ Ba 08/09', 'cuộc họp mới thứ Ba', 'mời thứ Ba họp', 'lịch học môn MOB301 thứ Ba', 'moi toi hop thu Ba', 'thứ 2 và thứ 4 tuần này'])('does not infer repetition from %s', text => {
    expect(mentionsRepeat(text)).toBe(false); expect(rule(weekly([2]), '2026-09-08', text)).toEqual({ stated: false });
  });
  it.each([['T2-T6 hằng tuần', '2026-09-07', weekly([1, 5])], ['T2–T6 hằng tuần', '2026-09-07', weekly([1, 2, 3, 4, 5])], ['thứ Ba tuần chẵn hằng tuần', '2026-09-08', weekly([2])],
    ['thứ Ba hằng tuần trừ ngày lễ', '2026-09-08', weekly([2])], ['thứ Ba hằng tuần', '2026-09-09', weekly([3])], ['thứ Ba hằng tuần', '2026-09-09', weekly([2])],
    ['hằng tháng ngày 5', '2026-09-06', { frequency: 'monthly', interval: 1, monthDay: 6 }], ['thứ Ba hằng tuần', '2026-09-08', { frequency: 'hourly', interval: 1 }], ['mỗi 2 tuần thứ Ba', '2026-09-08', weekly([2])],
    ['họp định kỳ', '2026-09-08', weekly([2])]])('leaves %s to the user', (text, date, value) => expect(rule(value, date, text)).toEqual({ stated: true }));
  it.each([
    ['tập gym mỗi tối thứ 2 4 6 lúc 19h', [1, 3, 5]], ['tap gym moi toi thu 2 4 6 luc 19h', [1, 3, 5]], ['học thứ 3 5 7', [2, 4, 6]], ['thu 2 4 6 19h', [1, 3, 5]], ['thứ 2 4 6h', [1, 3]],
    ['các tối thứ hai tư sáu', [1, 3, 5]], ['cac toi thu hai tu sau', [1, 3, 5]], ['T3 T5 9h', [2, 4]], ['T2 4 6 7h', [1, 3, 5]], ['thứ 246 lúc 7h', [1, 3, 5]], ['thứ 357', [2, 4, 6]],
    ['thứ 3 5 hằng tuần', [2, 4]], ['thứ 7 cn 8h', [6, 7]], ['mỗi tối thứ Ba 19h', [2]],
  ])('reads the weekday list in %s', (text, days) => {
    const date = `2026-09-${String(6 + days[0]).padStart(2, '0')}`;
    expect(rule(weekly(days), date, text)).toEqual({ stated: true, recurrence: weekly(days) });
    expect(rule({ frequency: 'daily', interval: 1 }, date, text)).toEqual({ stated: true });
  });
  it.each(['thứ 2 9h', 'thứ 2 4h', 'thứ 2 4 giờ', 'thu 2 6 gio', 'thứ 3 15/12', 'thứ 3 5/11', 'thứ 2 3 tháng 11', 'thứ 2 lúc 4 giờ', 'thứ Ba tuần sau', 'thứ hai sau', 'thu ba nam sau', 'thu ba tu 9h', 'thứ ba năm 2027',
    'thứ 3 5 người', 'thứ 3 5 phút nữa', 'thứ 4 2 người', 'lớp 246', 'phòng 357', 'thứ 2 4 6 tuần sau', 'thu 23 thang 12'])('does not read a repeat in %s', text => expect(mentionsRepeat(text)).toBe(false));
  it('keeps the calculated date of a space-separated list without a false alarm', () => {
    const text = 'tập gym mỗi tối thứ 2 4 6 lúc 19h', value = { date: '2026-12-23', endDate: '2026-12-23', start: '19:00' };
    const { recurrence } = rule(weekly([1, 3, 5]), '2026-12-23', text);
    expect(recurrence).toEqual(weekly([1, 3, 5]));
    expect(scheduleWarnings(draft(value), text, text, reference, recurrence)).toEqual(['RECURRENCE_NO_END']);
  });
  it('removes an end that is not written', () => {
    expect(rule(weekly([2], { until: '2026-12-15' }), '2026-09-08', 'thứ Ba hằng tuần đến hết học kỳ').recurrence).toEqual(weekly([2]));
    expect(rule(weekly([1, 3], { count: 10 }), '2026-09-07', 'T2, T4 hằng tuần trong 10 tuần').recurrence).toEqual(weekly([1, 3]));
  });
  it('warns for an open end, a dropped rule, and accepts a calculated first occurrence', () => {
    const text = 'T2-T4-T6 9h30 từ 08/09', value = { date: '2026-09-09', endDate: '2026-09-09' }, { recurrence } = rule(weekly([1, 3, 5]), '2026-09-09', text);
    expect(scheduleWarnings(draft(value), text, text, reference, recurrence)).toEqual(['RECURRENCE_NO_END']);
    expect(scheduleWarnings(draft(value), text, text, reference)).toEqual(['RECURRENCE_NEEDS_REVIEW']);
    expect(scheduleWarnings(draft({ date: '2026-09-11', endDate: '2026-09-11' }), text, text, reference, recurrence)).toEqual(['DATE_NOT_IN_SOURCE', 'RECURRENCE_NO_END']);
  });
  it('keeps one occurrence short instead of spanning the series', () => {
    const value = weekly([2], { until: '2026-12-15' }) as any;
    expect(occurrenceEndDate('2026-09-08', '2026-12-15', '13:30', '16:30', value, '2026-12-15')).toBe('2026-09-08');
    expect(occurrenceEndDate('2026-09-08', '2026-12-15', '22:00', '02:00', value)).toBe('2026-09-09');
    expect(occurrenceEndDate('2026-09-08', '2026-09-09', '22:00', '02:00', value)).toBe('2026-09-09');
  });
});

describe('stated places only', () => {
  it.each([
    ['Họp nhóm đồ án tại phòng B2-305', undefined, 'hop nhom do an tai phong B2-305', 'Họp nhóm đồ án', 'phòng B2-305'],
    ['Họp nhóm tại phòng B2-305', 'B2-305', 'họp nhóm ở phòng B2-305', 'Họp nhóm', 'B2-305'],
    ['Họp nhóm', 'Phòng 305, Tòa B2', 'toa B2 phong 305', 'Họp nhóm', 'Phòng 305, Tòa B2'],
    ['Họp nhóm', 'Phòng 999', 'họp nhóm phòng 305', 'Họp nhóm', undefined],
    ['Dọn phòng 305', 'phòng 305', 'dọn phòng 305', 'Dọn phòng 305', 'phòng 305'],
    ['Họp nhóm', 30, 'họp nhóm', 'Họp nhóm', undefined],
  ])('grounds %s / %s', (title, location, text, expectedTitle, expectedLocation) => {
    const result = groundPlace(title, location, text);
    expect(result).toEqual({ title: expectedTitle, ...(expectedLocation ? { location: expectedLocation } : {}) });
    expect(groundPlace(result.title, result.location, text)).toEqual(result);
  });
  it('cleans whitespace and refuses overlong text without truncating', () => {
    expect(cleanLocation(' Phòng\n 305 ')).toBe('Phòng 305'); expect(cleanLocation('x'.repeat(200))).toHaveLength(200);
    for (const value of ['x'.repeat(201), ' ', null, 5]) expect(cleanLocation(value)).toBeUndefined();
  });
});
