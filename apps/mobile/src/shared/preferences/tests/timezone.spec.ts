import { appTimezone, canonicalTimezone, setAppTimezonePreference, wallInstant, zonedParts } from '../timezone';
afterEach(() => setAppTimezonePreference('system'));
it('shows the same instant on A in Vietnam and B in New York, then B manually selects Vietnam', () => {
  setAppTimezonePreference('Asia/Ho_Chi_Minh');
  const instant = wallInstant('2026-10-26', '07:00', appTimezone());
  expect(instant).toBe('2026-10-26T00:00:00.000Z');
  setAppTimezonePreference('America/New_York');
  expect(zonedParts(instant, appTimezone())).toEqual({ date: '2026-10-25', time: '20:00' });
  setAppTimezonePreference('Asia/Ho_Chi_Minh');
  expect(zonedParts(instant, appTimezone())).toEqual({ date: '2026-10-26', time: '07:00' });
});
it.each([
  ['2026-01-12', '07:00', 'Asia/Ho_Chi_Minh', 'America/New_York', '19:00'],
  ['2026-07-12', '07:00', 'Asia/Ho_Chi_Minh', 'America/New_York', '20:00'],
  ['2026-10-26', '00:30', 'Pacific/Kiritimati', 'Etc/GMT+12', '22:30'],
])('uses event-date offsets and not a fixed USA twelve-hour difference', (date, time, from, to, expected) => {
  expect(zonedParts(wallInstant(date, time, from), to).time).toBe(expected);
});
it.each([
  ['2026-03-08', '02:30', 'America/New_York', 'GAP'],
  ['2026-11-01', '01:30', 'America/New_York', 'AMBIGUOUS'],
  ['2026-10-04', '02:15', 'Australia/Lord_Howe', 'GAP'],
  ['2026-04-05', '01:45', 'Australia/Lord_Howe', 'AMBIGUOUS'],
])('rejects missing/repeated wall times, including half-hour transitions', (date, time, zone, error) => {
  expect(() => wallInstant(date, time, zone)).toThrow(error);
});
it('validates IANA context, real dates and alias canonicalization', () => {
  expect(canonicalTimezone('Not/A_Zone')).toBeNull();
  expect(canonicalTimezone('+07:00')).toBeNull();
  expect(canonicalTimezone('US/Eastern')).toBe(canonicalTimezone('America/New_York'));
  expect(() => wallInstant('2026-02-30', '09:00', 'UTC')).toThrow();
  setAppTimezonePreference('Not/A_Zone'); expect(() => appTimezone()).toThrow('TIMEZONE_INVALID');
});
