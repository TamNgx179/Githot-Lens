export type RepeatRule = { frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'; interval: number; weekdays?: number[]; monthDay?: number; ordinal?: number; weekday?: number; until?: string; count?: number };
export type CalendarColor = { key: string; color: string; name: string };
const dayNames = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export function validCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function nextCalendarDate(value: string, offset = 1): string {
  const date = new Date(value + 'T12:00:00Z'); date.setUTCDate(date.getUTCDate() + offset); return date.toISOString().slice(0, 10);
}
/** Strict structured input only, never an arbitrary RRULE supplied by chat/client. */
export function normalizeRepeat(value: unknown, startDate: string): RepeatRule | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('CALENDAR_REPEAT_INVALID');
  const rule = value as Record<string, unknown>;
  if (!validCalendarDate(startDate) || Object.keys(rule).some(key => !['frequency', 'interval', 'weekdays', 'monthDay', 'ordinal', 'weekday', 'until', 'count'].includes(key)) ||
    !['daily', 'weekly', 'monthly', 'yearly'].includes(rule.frequency as string) ||
    !Number.isInteger(rule.interval) || Number(rule.interval) < 1 || Number(rule.interval) > 99 ||
    rule.until !== undefined && rule.count !== undefined) throw new Error('CALENDAR_REPEAT_INVALID');
  const result: RepeatRule = { frequency: rule.frequency as RepeatRule['frequency'], interval: Number(rule.interval) };
  if (rule.frequency === 'weekly') {
    const days = rule.weekdays;
    const first = (new Date(startDate + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
    if (!Array.isArray(days) || !days.length || days.length > 7 || days.some(day => !Number.isInteger(day) || day < 1 || day > 7) ||
      new Set(days).size !== days.length || !days.includes(first)) throw new Error('CALENDAR_REPEAT_INVALID');
    result.weekdays = [...days].sort((a, b) => a - b);
  } else if (rule.weekdays !== undefined) throw new Error('CALENDAR_REPEAT_INVALID');
  if (rule.monthDay !== undefined || rule.ordinal !== undefined || rule.weekday !== undefined) {
    if (rule.frequency !== 'monthly') throw new Error('CALENDAR_REPEAT_INVALID');
    const day = new Date(startDate + 'T12:00:00Z'), monthDay = day.getUTCDate();
    const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    if (rule.monthDay !== undefined) {
      if (rule.ordinal !== undefined || rule.weekday !== undefined || !Number.isInteger(rule.monthDay) ||
        !(rule.monthDay === -1 || Number(rule.monthDay) >= 1 && Number(rule.monthDay) <= 31) ||
        monthDay !== (rule.monthDay === -1 ? last : rule.monthDay)) throw new Error('CALENDAR_REPEAT_INVALID');
      result.monthDay = Number(rule.monthDay);
    } else {
      if (!Number.isInteger(rule.ordinal) || ![-1, 1, 2, 3, 4, 5].includes(Number(rule.ordinal)) ||
        !Number.isInteger(rule.weekday) || Number(rule.weekday) < 1 || Number(rule.weekday) > 7 ||
        Number(rule.weekday) !== (day.getUTCDay() + 6) % 7 + 1 ||
        (rule.ordinal === -1 ? monthDay + 7 <= last : Math.ceil(monthDay / 7) !== rule.ordinal)) throw new Error('CALENDAR_REPEAT_INVALID');
      result.ordinal = Number(rule.ordinal); result.weekday = Number(rule.weekday);
    }
  }
  if (rule.until !== undefined) {
    if (!validCalendarDate(rule.until) || rule.until < startDate || rule.until > '2100-12-31') throw new Error('CALENDAR_REPEAT_INVALID');
    result.until = rule.until;
  }
  if (rule.count !== undefined) {
    if (!Number.isInteger(rule.count) || Number(rule.count) < 1 || Number(rule.count) > 999) throw new Error('CALENDAR_REPEAT_INVALID');
    result.count = Number(rule.count);
  }
  return result;
}
export function repeatRRule(rule: RepeatRule, untilInstant?: string): string {
  let text = 'FREQ=' + rule.frequency.toUpperCase() + ';INTERVAL=' + rule.interval + ';WKST=MO';
  if (rule.weekdays) text += ';BYDAY=' + rule.weekdays.map(day => dayNames[day - 1]).join(',');
  if (rule.monthDay !== undefined) text += ';BYMONTHDAY=' + rule.monthDay;
  if (rule.ordinal !== undefined) text += ';BYDAY=' + rule.ordinal + dayNames[rule.weekday! - 1];
  if (rule.count !== undefined) text += ';COUNT=' + rule.count;
  if (rule.until) text += ';UNTIL=' + (untilInstant || rule.until).replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return text;
}
/** Find a matching DTSTART for a preset. UI must ask before applying a changed date. */
export function nextRepeatDate(rule: RepeatRule, date: string): string | null {
  if (!validCalendarDate(date)) return null;
  let candidate = date;
  for (let i = 0; i < 370 && candidate <= '2100-12-31'; i++, candidate = nextCalendarDate(candidate)) {
    try { normalizeRepeat(rule, candidate); return candidate; } catch { /* bounded calendar-day search */ }
  }
  return null;
}
/** Unknown/exotic external rules are deliberately not editable through a lossy form. */
export function parseRepeat(lines: unknown, date: string, timezone = 'UTC'): RepeatRule | null | undefined {
  if (lines === undefined || lines === null || Array.isArray(lines) && !lines.length) return null;
  if (!Array.isArray(lines) || lines.length !== 1 || typeof lines[0] !== 'string' || !lines[0].startsWith('RRULE:')) return undefined;
  const entries = lines[0].slice(6).split(';').map((part: string) => part.split('='));
  if (entries.some((entry: string[]) => entry.length !== 2) || new Set(entries.map((entry: string[]) => entry[0])).size !== entries.length) return undefined;
  const parts = Object.fromEntries(entries);
  if (Object.keys(parts).some(key => !['FREQ', 'INTERVAL', 'WKST', 'BYDAY', 'BYMONTHDAY', 'COUNT', 'UNTIL'].includes(key)) ||
    parts.WKST && parts.WKST !== 'MO') return undefined;
  const until = parts.UNTIL?.match(/^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z)?$/);
  if (parts.UNTIL && !until) return undefined;
  try {
    let untilDate = until ? until[1] + '-' + until[2] + '-' + until[3] : undefined;
    if (until && parts.UNTIL.includes('T')) {
      const instant = parts.UNTIL.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z');
      untilDate = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
    }
    const ordinal = parts.FREQ === 'MONTHLY' ? parts.BYDAY?.match(/^(-1|[1-5])(MO|TU|WE|TH|FR|SA|SU)$/) : null;
    if (parts.BYDAY && parts.FREQ === 'MONTHLY' && !ordinal || parts.BYMONTHDAY && !/^(?:-1|[1-9]|[12]\d|3[01])$/.test(parts.BYMONTHDAY)) return undefined;
    return normalizeRepeat({ frequency: parts.FREQ?.toLowerCase(), interval: Number(parts.INTERVAL || 1),
      ...(ordinal ? { ordinal: Number(ordinal[1]), weekday: dayNames.indexOf(ordinal[2]) + 1 } : parts.BYDAY ? { weekdays: parts.BYDAY.split(',').map((day: string) => dayNames.indexOf(day) + 1) } : parts.FREQ === 'WEEKLY' ? { weekdays: [(new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1] } : {}),
      ...(parts.BYMONTHDAY ? { monthDay: Number(parts.BYMONTHDAY) } : {}),
      ...(parts.COUNT ? { count: Number(parts.COUNT) } : {}),
      ...(untilDate ? { until: untilDate } : {}) }, date);
  } catch { return undefined; }
}
