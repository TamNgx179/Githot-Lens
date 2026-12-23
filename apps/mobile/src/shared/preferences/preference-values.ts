export type ThemeMode = 'light' | 'dark';
export type Language = 'en' | 'vi';
import { canonicalTimezone } from './timezone';
export type Preferences = { mode: ThemeMode; language: Language; timezone: string;
  /** Set once the opening animation has started; unset on a fresh install. */
  introSeen?: true };
export const defaultPreferences: Preferences = { mode: 'light', language: 'en', timezone: 'system' };
export function normalizePreferences(value: unknown): Preferences {
  const saved = value as Partial<Preferences> | null;
  // Legacy "system" becomes Light; Auto is no longer a preference.
  return { mode: saved?.mode === 'dark' ? 'dark' : 'light', language: saved?.language === 'vi' ? 'vi' : 'en',
    timezone: saved?.timezone === 'system' ? 'system' : canonicalTimezone(saved?.timezone) || 'system',
    ...(saved?.introSeen === true ? { introSeen: true as const } : {}) };
}
