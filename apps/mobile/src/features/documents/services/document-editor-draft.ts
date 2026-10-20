import { DocumentError, type DocumentEditorDraft } from '../types/document.types';
import { TEXT_LIMITS, utf8Bytes } from './text-ingestion';

/** A separate bounded draft budget; empty corrections are valid and text stays exact. */
export function validateEditorDrafts(drafts: readonly DocumentEditorDraft[], availablePages: readonly number[], version: number): void {
  if (!Array.isArray(drafts) || drafts.length > TEXT_LIMITS.pages) throw new DocumentError('INVALID_EDITOR_DRAFT');
  const seen = new Set<number>();
  let chars = 0; let bytes = 0;
  for (const draft of drafts) {
    if (!draft || !Number.isInteger(draft.page) || !availablePages.includes(draft.page) || seen.has(draft.page) ||
      !Number.isSafeInteger(draft.baseVersion) || draft.baseVersion < 1 || draft.baseVersion > version ||
      typeof draft.text !== 'string' || !Number.isFinite(draft.savedAt)) throw new DocumentError('INVALID_EDITOR_DRAFT');
    if (draft.text.includes('\0')) throw new DocumentError('BINARY_TEXT');
    seen.add(draft.page); chars += draft.text.length; bytes += utf8Bytes(draft.text);
  }
  if (chars > TEXT_LIMITS.chars || bytes > TEXT_LIMITS.bytes) throw new DocumentError('EDITOR_DRAFT_LIMIT');
}
