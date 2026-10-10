import { defaultPreferences, normalizePreferences } from '../preference-values';
describe('Explicit light/dark preferences', () => {
  it('starts with light and English', () => expect(defaultPreferences).toEqual({ mode: 'light', language: 'en' }));
  it('migrates legacy Auto without exposing it as a choice', () => expect(normalizePreferences({ mode: 'system', language: 'vi' })).toEqual({ mode: 'light', language: 'vi' }));
  it('retains dark and Vietnamese', () => expect(normalizePreferences({ mode: 'dark', language: 'vi' })).toEqual({ mode: 'dark', language: 'vi' }));
  it('falls back safely on invalid persisted preferences', () => expect(normalizePreferences(null)).toEqual(defaultPreferences));
});
