import { timezoneLabel, timezoneMatches, timezoneOffset } from '../timezone-labels';

it('labels regions without replacing their stable IANA identity', () => {
  expect(timezoneLabel('America/New_York', 'en')).toBe('New York');
  expect(timezoneLabel('Asia/Ho_Chi_Minh', 'vi')).toBe('TP. Hồ Chí Minh');
  expect(timezoneLabel('UTC', 'vi')).toBe('Giờ quốc tế');
  expect(timezoneMatches('Asia/Saigon', 'viet nam', 'vi')).toBe(true);
  expect(timezoneMatches('Asia/Ho_Chi_Minh', 'sai gon', 'vi')).toBe(true);
  expect(timezoneMatches('America/New_York', 'new york', 'en')).toBe(true);
  expect(timezoneMatches('America/New_York', 'America/New_York', 'en')).toBe(true);
  expect(timezoneMatches('America/New_York', 'invalid city', 'en')).toBe(false);
});
it('uses the supplied instant for seasonal offsets instead of a fixed US offset', () => {
  expect(timezoneOffset('America/New_York', Date.parse('2026-01-15T12:00:59.999Z'))).toBe('UTC−05:00');
  expect(timezoneOffset('America/New_York', Date.parse('2026-07-15T12:00:00Z'))).toBe('UTC−04:00');
  expect(timezoneOffset('Asia/Ho_Chi_Minh', Date.parse('2026-07-15T23:59:59Z'))).toBe('UTC+07:00');
});
it('handles fractional offsets/date boundaries and rejects invalid presentation input', () => {
  const now = Date.parse('2026-10-28T23:45:00Z');
  expect(timezoneOffset('Asia/Kathmandu', now)).toBe('UTC+05:45');
  expect(timezoneOffset('Pacific/Kiritimati', now)).toBe('UTC+14:00');
  expect(timezoneOffset('UTC', now)).toBe('UTC+00:00');
  expect(timezoneOffset('invalid/zone', now)).toBe('');
  expect(timezoneOffset('UTC', NaN)).toBe('');
});
