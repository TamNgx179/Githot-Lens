jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
import { importError } from '../components/DocumentImportPanel';
import { NATIVE_ERROR_CODES } from '../services/native-binding';

const en = (english: string) => english;
const vi = (_english: string, vietnamese: string) => vietnamese;
const GENERIC = importError('SOMETHING_UNKNOWN', en);

describe('import error copy (EN/VI)', () => {
  it('gives every native error a non-empty message in both languages without leaking the raw code', () => {
    for (const code of NATIVE_ERROR_CODES) {
      for (const t of [en, vi]) {
        const message = importError(code, t);
        expect(message.trim()).not.toBe('');
        expect(message).not.toContain(code);
      }
      expect(importError(code, vi)).not.toBe(importError(code, en));
    }
  });

  it('explains user-fixable file problems instead of the generic failure', () => {
    const actionable = ['EMPTY_FILE', 'FILE_TOO_LARGE', 'UNSUPPORTED_TYPE', 'INVALID_PAGE_COUNT', 'PDF_LOCKED', 'PDF_INVALID',
      'IMAGE_INVALID', 'IMAGE_TOO_LARGE', 'PERMISSION_DENIED', 'SOURCE_UNREADABLE', 'DISK_FULL', 'OUT_OF_MEMORY', 'TEXT_TOO_LONG'];
    for (const code of actionable) expect(importError(code, en)).not.toBe(GENERIC);
    expect(new Set(['PDF_INVALID', 'PDF_LOCKED', 'UNSUPPORTED_TYPE', 'EMPTY_FILE'].map((code) => importError(code, en))).size).toBe(4);
  });

  it('says the type is checked from real content, so a renamed file is not trusted', () => {
    expect(importError('UNSUPPORTED_TYPE', en)).toContain('real content');
    expect(importError('UNSUPPORTED_TYPE', vi)).toContain('nội dung thật');
  });
});
