import { queryAgenda, searchTitle } from '../model/agenda-query';
import type { CalendarItem } from '../services/calendar-api';
const selected = '2026-12-16';
const event = (id: string, change: Partial<CalendarItem> = {}): CalendarItem => ({ id, title: 'Đặt lịch họp', date: selected, endDate: selected, start: '09:00', end: '11:00', allDay: false, editable: true, location: '', note: '', ...change });
it.each(['dat lich HOP', 'ĐẶT LỊCH HỌP', 'đặt lịch họp'])('folds Vietnamese titles: %s', query => {
  expect(queryAgenda([event('1')], selected, query).map(x => x.id)).toEqual(['1']);
});
it('folds whitespace and d-with-stroke, preserving non-Latin text and literal matching', () => {
  expect(searchTitle('  ĐẶT   lịch ')).toBe('dat lich'); expect(searchTitle('你好')).toBe('你好');
  expect(queryAgenda([event('1', { title: 'Meet [QA]' })], selected, '[QA]')).toHaveLength(1);
  expect(queryAgenda([event('1')], selected, '.*')).toHaveLength(0);
});
it('searches only selected day and preserves original titles and distinct-calendar copies', () => {
  const events = [event('a'), event('b'), event('outside', { date: '2026-12-17', endDate: '2026-12-17' })];
  expect(queryAgenda(events, selected, 'dat').map(x => x.id)).toEqual(['a', 'b']);
  expect(events[0].title).toBe('Đặt lịch họp'); expect(queryAgenda(events, selected, '   ')).toHaveLength(2);
});
it('uses exclusive all-day and overnight ends at midnight', () => {
  const events = [event('night', { date: '2026-12-15', start: '23:00', end: '01:00' }), event('all', { allDay: true, endDate: '2026-12-17' }), event('midnight', { date: '2026-12-15', start: '23:00', end: '00:00' })];
  expect(queryAgenda(events, selected, '').map(x => x.id)).toEqual(['all', 'night']);
  expect(queryAgenda([event('all', { allDay: true, endDate: '2026-12-17' })], '2026-12-17', '')).toEqual([]);
});
