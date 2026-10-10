export type ThemeMode = 'light' | 'dark';
export type Language = 'en' | 'vi';
export type Preferences = { mode: ThemeMode; language: Language };
export const defaultPreferences: Preferences = { mode: 'light', language: 'en' };
export function normalizePreferences(value: unknown): Preferences {
  const saved = value as Partial<Preferences> | null;
  // Legacy "system" becomes Light; Auto is no longer a preference.
  return { mode: saved?.mode === 'dark' ? 'dark' : 'light', language: saved?.language === 'vi' ? 'vi' : 'en' };
}
