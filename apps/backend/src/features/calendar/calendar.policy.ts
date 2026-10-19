export class CalendarFailure extends Error {
  constructor(public code: string, public status = 503, public retryAfterMs = 0, public unknown = false) { super(code); }
}
export function classifyGoogle(status: number, reason: string, retryAfter: string | null, write = false): CalendarFailure {
  const seconds = Number(retryAfter), date = Date.parse(retryAfter || '');
  const floor = retryAfter ? Math.max(0, Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(date) ? date - Date.now() : 0) : 0;
  if (status === 401) return new CalendarFailure('RECONNECT_REQUIRED', 401);
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') return new CalendarFailure('QUOTA_PAUSED', 403, floor);
  if (status === 429 || ['rateLimitExceeded', 'userRateLimitExceeded'].includes(reason)) return new CalendarFailure('RATE_LIMITED', 429, floor, write);
  if (status >= 500) return new CalendarFailure('PROVIDER_TEMPORARY', status, floor, write);
  if (status === 410) return new CalendarFailure(reason === 'deleted' ? 'EVENT_GONE' : 'CURSOR_EXPIRED', status);
  if (status === 412) return new CalendarFailure('EVENT_CONFLICT', status);
  if (status === 409) return new CalendarFailure('EVENT_DUPLICATE', status, 0, write);
  if (status === 404) return new CalendarFailure('EVENT_GONE', status);
  return new CalendarFailure(status === 403 ? 'PERMISSION_REQUIRED' : 'PROVIDER_INVALID', status);
}
export function recoveryDelay(retries: number, floor = 0, random = Math.random): number {
  const base = [60000, 120000, 240000, 300000][Math.min(3, retries)];
  return Math.max(base, floor) + Math.floor(base * .25 * random());
}
export function reconcileDelay(random = Math.random) { return Math.floor(900000 * (.75 + .5 * random())); }
export const retryable = (code: string) => ['RATE_LIMITED', 'PROVIDER_TEMPORARY', 'TRANSPORT_UNAVAILABLE'].includes(code);
