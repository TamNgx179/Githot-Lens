import { canonicalTimezone, zonedParts } from './timezone';

/** Presentation only: the offset is for the supplied instant, never an event conversion rule. */
export function timezoneLabel(zone: string, language: string) {
  if (zone === 'UTC') return language === 'vi' ? 'Giờ quốc tế' : 'Coordinated Universal Time';
  if (['Asia/Saigon', 'Asia/Ho_Chi_Minh'].includes(zone)) return language === 'vi' ? 'TP. Hồ Chí Minh' : 'Ho Chi Minh City';
  return zone.split('/').slice(1).join(' / ').replace(/_/g, ' ') || zone;
}
export function timezoneOffset(zone: string, now: number) {
  if (!canonicalTimezone(zone) || !Number.isFinite(now)) return '';
  try {
    const parts = zonedParts(now, zone);
    const minutes = Math.round((Date.parse(`${parts.date}T${parts.time}:00Z`) - Math.floor(now / 60000) * 60000) / 60000);
    const sign = minutes < 0 ? '−' : '+';
    return `UTC${sign}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
  } catch { return ''; }
}
export function timezoneMatches(zone: string, query: string, language: string) {
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/_/g, ' ').toLowerCase();
  const alias = ['Asia/Saigon', 'Asia/Ho_Chi_Minh'].includes(zone) ? 'Vietnam Việt Nam Ho Chi Minh Sài Gòn' : '';
  return normalize(`${zone} ${timezoneLabel(zone, language)} ${alias}`).includes(normalize(query.trim()));
}
