import type { CalendarColor } from './calendar-options';
import { calendarColorAffordance } from '../../../shared/preferences/palette';

/** Select only a supported blue. The returned provider key (or shared RGB key) is real intent. */
export function defaultSourceBlue(colors: CalendarColor[]): CalendarColor | null {
  const valid = colors.filter(color => /^#[a-f\d]{6}$/i.test(color.color));
  const exact = valid.find(color => color.color.toUpperCase() === calendarColorAffordance);
  if (exact) return exact;
  const components = (color: string) => [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const target = components(calendarColorAffordance);
  return valid.map(color => ({ color, rgb: components(color.color) }))
    .filter(({ rgb: [r, g, b] }) => b >= 120 && b - r >= 25 && b >= g && g - r >= 10)
    .sort((a, b) => a.rgb.reduce((sum, value, index) => sum + (value - target[index]) ** 2, 0) - b.rgb.reduce((sum, value, index) => sum + (value - target[index]) ** 2, 0) || a.color.key.localeCompare(b.color.key))[0]?.color || null;
}

/** A calendar without a suitable blue still gets one of its own colors. */
export const defaultSourceColor = (colors: CalendarColor[]): CalendarColor | null =>
  defaultSourceBlue(colors) ?? colors.find(color => /^#[a-f\d]{6}$/i.test(color.color)) ?? null;

export function colorColumns(width: number, fontScale = 1) {
  return Math.max(1, Math.min(6, Math.floor(Math.max(0, width) / (Math.max(48, 48 * fontScale) + 4))));
}
