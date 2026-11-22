import { validateEditorDrafts } from '../services/document-editor-draft';
import { TEXT_LIMITS } from '../services/text-ingestion';
import type { DocumentEditorDraft } from '../types/document.types';

const pages = [1, 2, 5] as const;
const version = 6;

function draft(page: number, overrides: Partial<DocumentEditorDraft> = {}): DocumentEditorDraft {
  return { page, baseVersion: version, savedAt: 1000, text: 'Updated page text', ...overrides };
}

describe('durable page drafts', () => {
  it('accepts an empty draft list for a new or cleared document', () => {
    expect(() => validateEditorDrafts([], [], version)).not.toThrow();
  });

  it('accepts distinct pages even if they were edited out of order', () => {
    const drafts = [draft(5), draft(1), draft(2)];

    expect(() => validateEditorDrafts(drafts, pages, version)).not.toThrow();
  });

  it('accepts historical base versions for the caller to handle conflicts', () => {
    const drafts = [
      draft(2, { baseVersion: 1 }),
      draft(5, { baseVersion: version - 1 }),
    ];

    expect(() => validateEditorDrafts(drafts, pages, version)).not.toThrow();
  });

  it('accepts a deliberate empty correction', () => {
    expect(() => validateEditorDrafts([draft(1, { text: '' })], pages, version)).not.toThrow();
  });

  it('leaves exact corrections and timestamps untouched', () => {
    const original = Object.freeze(draft(1, { text: '\uFEFF  first\r\nsecond\n  ', savedAt: 0 }));
    const input = Object.freeze([original]);

    validateEditorDrafts(input, pages, version);

    expect(input[0]).toBe(original);
    expect(input[0].text).toBe('\uFEFF  first\r\nsecond\n  ');
    expect(input[0].savedAt).toBe(0);
  });

  it('rejects drafts for pages that are not currently available', () => {
    expect(() => validateEditorDrafts([draft(1), draft(3)], pages, version)).toThrow('INVALID_EDITOR_DRAFT');
  });

  it('rejects duplicate page drafts regardless of base version and timestamp', () => {
    const drafts = [draft(5, { baseVersion: 2, savedAt: 1 }), draft(5, { savedAt: 2 })];

    expect(() => validateEditorDrafts(drafts, pages, version)).toThrow('INVALID_EDITOR_DRAFT');
  });

  it.each<[string, Partial<DocumentEditorDraft>]>([
    ['fractional page', { page: 1.5 }],
    ['zero page', { page: 0 }],
    ['unknown page', { page: NaN }],
    ['zero version', { baseVersion: 0 }],
    ['fractional version', { baseVersion: 1.5 }],
    ['future version', { baseVersion: version + 1 }],
    ['unsafe version', { baseVersion: Number.MAX_SAFE_INTEGER + 1 }],
    ['missing save time', { savedAt: NaN }],
    ['infinite save time', { savedAt: Infinity }],
  ])('rejects a draft with %s', (_case, change) => {
    expect(() => validateEditorDrafts([draft(1, change)], pages, version)).toThrow('INVALID_EDITOR_DRAFT');
  });

  it('rejects malformed records read from old or corrupted persistence', () => {
    const malformed = [null, {}, { ...draft(1), text: ['unexpected structure'] }, { ...draft(1), savedAt: '1000' }];
    for (const value of malformed) {
      expect(() => validateEditorDrafts([value as DocumentEditorDraft], pages, version)).toThrow('INVALID_EDITOR_DRAFT');
    }
  });

  it('finds binary content even on a later page in the batch', () => {
    const drafts = [draft(1), draft(5, { text: 'valid prefix\0binary suffix' })];

    expect(() => validateEditorDrafts(drafts, pages, version)).toThrow('BINARY_TEXT');
  });
});

describe('editor draft storage budgets', () => {
  it('accepts the maximum number of distinct pages', () => {
    const pageNumbers = Array.from({ length: TEXT_LIMITS.pages }, (_, index) => index + 1);
    const drafts = pageNumbers.map(page => draft(page, { text: '' }));

    expect(() => validateEditorDrafts(drafts, pageNumbers, version)).not.toThrow();
  });

  it('rejects a document with too many drafts even if every page exists', () => {
    const pageNumbers = Array.from({ length: TEXT_LIMITS.pages + 1 }, (_, index) => index + 1);
    const drafts = pageNumbers.map(page => draft(page, { text: '' }));

    expect(() => validateEditorDrafts(drafts, pageNumbers, version)).toThrow('INVALID_EDITOR_DRAFT');
  });

  it('applies one combined character budget across page drafts', () => {
    const half = 'a'.repeat(TEXT_LIMITS.chars / 2);
    const first = draft(1, { text: half });
    const second = draft(2, { text: half });

    expect(() => validateEditorDrafts([first, second], pages, version)).not.toThrow();
    expect(() => validateEditorDrafts([first, second, draft(5, { text: 'x' })], pages, version))
      .toThrow('EDITOR_DRAFT_LIMIT');
  });

  it('counts a supplementary Unicode character as two UTF-16 code units', () => {
    const character = '\ud83d\ude80';
    const atLimit = character.repeat(TEXT_LIMITS.chars / 2);

    expect(() => validateEditorDrafts([draft(1, { text: atLimit })], pages, version)).not.toThrow();
    expect(() => validateEditorDrafts([draft(1, { text: atLimit + character })], pages, version))
      .toThrow('EDITOR_DRAFT_LIMIT');
  });
});
