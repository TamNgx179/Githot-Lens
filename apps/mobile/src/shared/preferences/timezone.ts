export function canonicalTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 80 || /^(?:[+-]|(?:UTC|GMT)[+-])/i.test(value)) return null;
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; } catch { return null; }
}
export function systemTimezone(): string | null { return canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone); }
let preference = 'system';
export function setAppTimezonePreference(value: string) { preference = value; }
export function appTimezone(): string {
  const zone = preference === 'system' ? systemTimezone() : canonicalTimezone(preference);
  if (!zone) throw new Error('CALENDAR_TIMEZONE_INVALID');
  return zone;
}
export function supportedTimezones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?(key: string): string[] };
  return [...new Set(['UTC', ...(intl.supportedValuesOf?.('timeZone') || []), systemTimezone()].filter((x): x is string => !!x))].sort();
}
export async function availableTimezones(): Promise<string[]> {
  const zones = supportedTimezones();
  try {
    const { requireOptionalNativeModule } = await import('expo-modules-core');
    const native = requireOptionalNativeModule<{ timezoneIds?(): Promise<string[]> }>('LensCalendar');
    const ids = await native?.timezoneIds?.();
    if (ids) for (const id of ids) { const canonical = canonicalTimezone(id); if (canonical) zones.push(canonical); }
  } catch { /* Intl catalog remains available on clients without a native module. */ }
  return [...new Set(zones)].sort();
}
export function zonedParts(instant: string | number, timezone: string) {
  if (!canonicalTimezone(timezone)) throw new Error('CALENDAR_TIMEZONE_INVALID');
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(instant)).map(item => [item.type, item.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export function wallInstant(date: string, time: string, timezone: string): string {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !canonicalTimezone(timezone)) throw new Error('CALENDAR_TIMEZONE_INVALID');
  const wall = Date.parse(`${date}T${time}:00Z`), offsets = new Set<number>();
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 10) !== date) throw new Error('CALENDAR_DATE_INVALID');
  for (let h = -36; h <= 36; h += 6) {
    const instant = wall + h * 3600000, p = zonedParts(instant, timezone);
    offsets.add(Date.parse(`${p.date}T${p.time}:00Z`) - instant);
  }
  const candidates = [...offsets].map(offset => wall - offset).filter(instant => { const p = zonedParts(instant, timezone); return p.date === date && p.time === time; });
  if (candidates.length !== 1) throw new Error(candidates.length ? 'CALENDAR_DST_AMBIGUOUS' : 'CALENDAR_DST_GAP');
  return new Date(candidates[0]).toISOString();
}
