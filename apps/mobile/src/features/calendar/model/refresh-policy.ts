import type { CalendarStatus } from '../services/calendar-api';

/** elapsed is monotonic time since this server status was received, not wall-clock drift. */
export function refreshGate(status: CalendarStatus | null, elapsed = 0, now = Date.now()) {
  if (!status) return { blocked: false, remaining: 0, unknown: false };
  const policy = status.manualRefresh;
  const until = Date.parse((policy ? policy.retryAt : status.retryAt) || ''), server = Date.parse(status.serverNow || '');
  const remaining = Number.isFinite(until) ? Math.max(0, until - (Number.isFinite(server) ? server + Math.max(0, elapsed) : now)) : 0;
  const unknown = !Number.isFinite(until) && (policy ? policy.blocked && policy.reason !== 'unavailable' : status.status === 'quota_paused' || /QUOTA|RATE_LIMIT/.test(status.error || '') || Boolean(status.retryAt));
  return { blocked: policy ? policy.blocked && (!Number.isFinite(until) || remaining > 0) : unknown || remaining > 0, remaining, unknown };
}
