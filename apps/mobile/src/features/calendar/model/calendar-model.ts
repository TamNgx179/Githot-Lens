/** Date navigation and confirmed draft validation, without bundled event data. */
import { normalizeRepeat, validCalendarDate, type RepeatRule } from './calendar-options';
export type CalendarDraft = { title: string; date: string; start: string; end: string; endDate?: string; allDay?: boolean; location?: string; recurrence?: RepeatRule | null; colorKey?: string | null; reminderMinutes?: number | null };
export type DraftErrors = Partial<Record<keyof CalendarDraft, 'required' | 'date' | 'time' | 'order' | 'length'>>;

export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function parseDate(key: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [year, month, day] = key.split('-').map(Number);
  if (year < 1800 || year > 2200) return null;
  const date = new Date(year, month - 1, day, 12);
  return dateKey(date) === key ? date : null;
}
export function shiftDate(key: string, days: number): string {
  const date = parseDate(key);
  if (!date) throw new Error('Invalid calendar date');
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function weekDates(selected: string): string[] {
  const date = parseDate(selected);
  if (!date) throw new Error('Invalid calendar date');
  const monday = shiftDate(selected, -((date.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => shiftDate(monday, index));
}
export function navigateWeek(selected: string, direction: -1 | 1): string {
  const next = shiftDate(selected, direction * 7);
  return next < '2026-01-01' ? '2026-01-01' : next > '2100-12-31' ? '2100-12-31' : next;
}
export function calendarRange(selected: string) {
  const days = weekDates(selected);
  return { startDate: days[0] < '2026-01-01' ? '2026-01-01' : days[0],
    endDate: shiftDate(days[6], 1) > '2101-01-01' ? '2101-01-01' : shiftDate(days[6], 1) };
}
export function monthDays(month: string): (string | null)[] {
  const date = parseDate(month);
  if (!date) throw new Error('Invalid calendar date');
  date.setDate(1);
  const blanks = (date.getDay() + 6) % 7;
  const count = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return [...Array<null>(blanks).fill(null), ...Array.from({ length: count }, (_, i) => {
    const day = new Date(date.getFullYear(), date.getMonth(), i + 1, 12);
    return dateKey(day);
  })];
}
export function shiftMonth(month: string, delta: number): string {
  const date = parseDate(month);
  if (!date) throw new Error('Invalid calendar date');
  date.setDate(1); date.setMonth(date.getMonth() + delta);
  const result = dateKey(date);
  return result < '2026-01-01' ? '2026-01-01' : result > '2100-12-01' ? '2100-12-01' : result;
}
export function weekColumns(width: number, fontScale: number): 4 | 7 {
  return width >= 336 && fontScale < 1.5 ? 7 : 4;
}
export function wheelIndex(offset: number, rowHeight: number, count: number): number {
  return Math.max(0, Math.min(count - 1, Math.round(offset / rowHeight)));
}
export function validateDraft(draft: CalendarDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.title.trim()) errors.title = 'required';
  else if (draft.title.trim().length > 120) errors.title = 'length';
  if (!draft.date.trim()) errors.date = 'required';
  else if (!parseDate(draft.date) || draft.date < '2026-01-01' || draft.date > '2100-12-31') errors.date = 'date';
  if (draft.endDate !== undefined && (!validCalendarDate(draft.endDate) || draft.endDate < draft.date || draft.endDate > '2100-12-31')) errors.endDate = 'date';
  try { normalizeRepeat(draft.recurrence, draft.date); } catch { errors.recurrence = 'date'; }
  if (draft.allDay !== undefined && typeof draft.allDay !== 'boolean') errors.allDay = 'required';
  if (draft.colorKey !== undefined && draft.colorKey !== null && (typeof draft.colorKey !== 'string' || !draft.colorKey.length || draft.colorKey.length > 128)) errors.colorKey = 'required';
  if (draft.location !== undefined && (typeof draft.location !== 'string' || draft.location.trim().length > 200)) errors.location = 'length';
  for (const field of draft.allDay ? [] : ['start', 'end'] as const) {
    if (!draft[field].trim()) errors[field] = 'required';
    else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft[field])) errors[field] = 'time';
  }
  if (!draft.allDay && !errors.start && !errors.end && (draft.endDate || draft.date) === draft.date && draft.end <= draft.start) errors.end = 'order';
  return errors;
}
