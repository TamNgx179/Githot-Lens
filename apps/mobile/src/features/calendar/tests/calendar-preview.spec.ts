import { calendarRange, dateKey, navigateWeek, parseDate, shiftDate, validateDraft, weekDates, type CalendarDraft } from '../model/calendar-model';
const valid: CalendarDraft = { title: 'Meeting', date: '2026-10-13', start: '09:00', end: '10:00' };
it('bounds sync ranges after distant date navigation at either supported year limit', () => {
  expect(calendarRange('2026-01-01')).toEqual({ startDate: '2026-01-01', endDate: '2026-01-05' });
  expect(calendarRange('2100-12-31')).toEqual({ startDate: '2100-12-27', endDate: '2101-01-01' });
  expect(calendarRange('2048-02-29')).toEqual({ startDate: '2048-02-24', endDate: '2048-03-02' });
});
describe('calendar date and draft validation', () => {
  it('uses local date rather than converting through UTC', () => { expect(dateKey(new Date(2026, 9, 13, 0, 15))).toBe('2026-10-13'); });
  it('starts on Monday and includes Sunday', () => { expect(weekDates('2026-10-18')).toEqual(['2026-10-12','2026-10-13','2026-10-14','2026-10-15','2026-10-16','2026-10-17','2026-10-18']); });
  it.each([['2026-12-31',1,'2027-01-01'],['2028-02-28',1,'2028-02-29'],['2028-02-29',1,'2028-03-01'],['2026-03-01',-1,'2026-02-28']])('navigates boundaries from %s', (date, days, expected) => { expect(shiftDate(date as string, days as number)).toBe(expected); });
  it('clamps navigation to authoring range', () => { expect(navigateWeek('2026-01-01',-1)).toBe('2026-01-01'); expect(navigateWeek('2100-12-31',1)).toBe('2100-12-31'); });
  it.each(['2026-02-29','2026-13-01','2026-00-01','2026-04-31','2026-1-01','bad'])('rejects invalid date %s', date => { expect(parseDate(date)).toBeNull(); expect(validateDraft({...valid,date}).date).toBe('date'); });
  it('validates all missing fields separately', () => { expect(validateDraft({title:' ',date:'',start:'',end:''})).toEqual({title:'required',date:'required',start:'required',end:'required'}); });
  it('enforces title and 2026–2100 date boundaries', () => {
    expect(validateDraft({...valid,title:'a'.repeat(120)})).toEqual({}); expect(validateDraft({...valid,title:'a'.repeat(121)}).title).toBe('length');
    for (const date of ['2025-12-31','2101-01-01']) expect(validateDraft({...valid,date}).date).toBe('date');
    expect(validateDraft({...valid,date:'2026-01-01'})).toEqual({});
  });
  it.each(['24:00','9:00','10:60','noon'])('rejects malformed time %s', start => { expect(validateDraft({...valid,start}).start).toBe('time'); });
  it.each(['09:00','08:59'])('rejects equal/reversed end %s', end => { expect(validateDraft({...valid,end}).end).toBe('order'); });
  it('accepts same-day time boundary', () => { expect(validateDraft({...valid,start:'00:00',end:'23:59'})).toEqual({}); });
});
