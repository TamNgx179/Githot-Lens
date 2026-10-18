import { refreshGate } from '../model/refresh-policy';
import type { CalendarStatus } from '../services/calendar-api';
const state = (extra: Partial<CalendarStatus> = {}): CalendarStatus => ({ configured: true, status: 'connected', generation: 1, calendarId: 'one', calendarName: 'One', timezone: 'UTC', retryAt: null, error: null, lastSyncedAt: null, ...extra });
it('uses server time plus monotonic elapsed even when local wall clock is far ahead or behind', () => {
  const value = state({ serverNow: '2026-10-18T10:00:00Z', retryAt: '2026-10-18T10:01:00Z' });
  for (const wall of [0, Date.parse('2100-01-01')]) {
    expect(refreshGate(value, 1000, wall)).toEqual({ blocked: true, remaining: 59000, unknown: false });
    expect(refreshGate(value, 60000, wall).blocked).toBe(false);
  }
});
it.each([null, 'invalid'])('keeps unknown quota/rate resets locked without fabricated expiry: %s', retryAt => {
  expect(refreshGate(state({ status: 'quota_paused', error: 'QUOTA_PAUSED', retryAt }), 999999).unknown).toBe(true);
  expect(refreshGate(state({ error: 'RATE_LIMITED', retryAt }), 999999).blocked).toBe(true);
});
it('honors a long Retry-After deadline without applying a hard-coded sixty second unlock', () => {
  const value = state({ error: 'RATE_LIMITED', serverNow: '2026-10-18T10:00:00Z', retryAt: '2026-10-18T10:10:00Z' });
  expect(refreshGate(value, 60000).remaining).toBe(540000);
  expect(refreshGate(value, 600000).blocked).toBe(false);
});
it('supports older API statuses without server time and does not lock ordinary cache state', () => {
  expect(refreshGate(state(), 0, 0).blocked).toBe(false);
  expect(refreshGate(null).blocked).toBe(false);
  expect(refreshGate(state({ retryAt: '2026-10-18T10:01:00Z' }), 0, Date.parse('2026-10-18T10:00:00Z')).remaining).toBe(60000);
});
it('uses explicit manual availability instead of legacy automatic scheduling deadlines', () => {
  const value = state({ retryAt: '2100-01-01', manualRefresh: { blocked: false, reason: null, retryAt: null } });
  expect(refreshGate(value, 0, 0)).toEqual({ blocked: false, remaining: 0, unknown: false });
});
it('honors actual budget reset against server time and does not call Redis outage Google quota', () => {
  const value = state({ serverNow: '2026-10-18T10:00:00Z', manualRefresh: { blocked: true, reason: 'budget', retryAt: '2026-10-18T10:00:30Z' } });
  expect(refreshGate(value, 0, 0).remaining).toBe(30000); expect(refreshGate(value, 30000, 0).blocked).toBe(false);
  expect(refreshGate(state({ manualRefresh: { blocked: true, reason: 'unavailable', retryAt: null } }))).toEqual({ blocked: true, remaining: 0, unknown: false });
});
