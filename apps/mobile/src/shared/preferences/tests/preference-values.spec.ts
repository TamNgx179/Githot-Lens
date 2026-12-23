import { defaultPreferences, normalizePreferences } from '../preference-values';
import { canonicalTimezone } from '../timezone';
describe('Explicit light/dark preferences', () => {
  it('starts with light and English and follows device timezone', () => expect(defaultPreferences).toEqual({ mode: 'light', language: 'en', timezone: 'system' }));
  it('migrates legacy Auto without exposing it as a choice', () => expect(normalizePreferences({ mode: 'system', language: 'vi' })).toEqual({ mode: 'light', language: 'vi', timezone: 'system' }));
  it('retains dark and Vietnamese', () => expect(normalizePreferences({ mode: 'dark', language: 'vi' })).toEqual({ mode: 'dark', language: 'vi', timezone: 'system' }));
  it('retains valid app zone and safely migrates corrupt zones without losing other preferences', () => {
    expect(normalizePreferences({ mode: 'dark', language: 'vi', timezone: 'Asia/Ho_Chi_Minh' }).timezone).toBe(canonicalTimezone('Asia/Ho_Chi_Minh'));
    expect(normalizePreferences({ mode: 'dark', language: 'vi', timezone: 'Bad/Zone' })).toEqual({ mode: 'dark', language: 'vi', timezone: 'system' });
  });
  it('keeps only a real intro-seen flag', () => {
    expect(normalizePreferences({ introSeen: true }).introSeen).toBe(true);
    expect(normalizePreferences({ introSeen: 'yes' })).toEqual(defaultPreferences);
  });
  it('falls back safely on invalid persisted preferences', () => expect(normalizePreferences(null)).toEqual(defaultPreferences));
});
