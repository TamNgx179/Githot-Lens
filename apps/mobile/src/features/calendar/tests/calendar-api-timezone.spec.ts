jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
import { createCalendarApi } from '../services/calendar-api';
import { appTimezone, setAppTimezonePreference } from '../../../shared/preferences/timezone';
import { createHttpClient } from '../../../shared/api/http-client';
const original = global.fetch;
afterEach(() => { global.fetch = original; setAppTimezonePreference('system'); });
it('actually transports the app zone for agenda, detail and operation without changing the relative path whitelist', async () => {
  setAppTimezonePreference('Asia/Ho_Chi_Minh'); const zone = appTimezone();
  const fetcher = jest.fn(async () => ({ ok: true, json: async () => ({ viewTimezone: zone, items: [] }) }));
  global.fetch = fetcher as any; const api = createCalendarApi('https://example.invalid');
  await api.events('synthetic'); await api.inspectEvent('synthetic', 'series_20261026'); await api.operation('synthetic', 'request-1');
  expect(fetcher.mock.calls.map(call => new URL((call as any)[0]).searchParams.get('timezone'))).toEqual([zone, zone, zone]);
  expect(new URL((fetcher.mock.calls[1] as any)[0]).pathname).toBe('/v1/calendar/events/series_20261026');
});
it('refuses an older backend without explicit view-zone acknowledgement rather than displaying calendar-default time', async () => {
  setAppTimezonePreference('UTC'); global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })) as any;
  await expect(createCalendarApi('https://example.invalid').events('synthetic')).rejects.toMatchObject({ code: 'CALENDAR_TIMEZONE_REBUILD_REQUIRED' });
});
it('keeps bearer local to its origin and rejects route injection or unbounded query values before fetch', async () => {
  const fetcher = jest.fn(); global.fetch = fetcher;
  const call = createHttpClient('https://example.invalid', (_status, code) => new Error(code), 'UNAVAILABLE');
  await expect(call('https://other.invalid', 'GET', undefined, 'synthetic')).rejects.toThrow('INVALID_API_PATH');
  await expect(call('calendar/events?timezone=UTC', 'GET', undefined, 'synthetic')).rejects.toThrow('INVALID_API_PATH');
  await expect(call('calendar/events', 'GET', undefined, 'synthetic', { timezone: 'x'.repeat(1025) })).rejects.toThrow('INVALID_API_QUERY');
  expect(fetcher).not.toHaveBeenCalled();
});
