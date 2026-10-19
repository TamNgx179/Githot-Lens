import { DocumentError, type DocumentPage } from '../types/document.types';

export const TEXT_LIMITS = Object.freeze({ bytes: 2 * 1024 * 1024, chars: 50_000, pages: 50 });

/** Counts UTF-8 bytes without a platform-specific TextEncoder/native dependency. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length &&
      text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function normalizeDocumentText(text: string): string {
  if (text.includes('\0')) throw new DocumentError('BINARY_TEXT');
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function validateDocumentText(text: string): void {
  if (!text.trim()) throw new DocumentError('EMPTY_TEXT');
  if (text.length > TEXT_LIMITS.chars || utf8Bytes(text) > TEXT_LIMITS.bytes) {
    throw new DocumentError('TEXT_LIMIT_EXCEEDED');
  }
}

export function ingestText(text: string): DocumentPage[] {
  // Check before normalization so removal of BOM/CR cannot bypass the raw limit.
  if (text.length > TEXT_LIMITS.chars || utf8Bytes(text) > TEXT_LIMITS.bytes) {
    throw new DocumentError('TEXT_LIMIT_EXCEEDED');
  }
  const normalized = normalizeDocumentText(text);
  validateDocumentText(normalized);
  return [{ page: 1, text: normalized, method: 'text' }];
}

export function validatePages(pages: readonly DocumentPage[]): void {
  if (!pages.length || pages.length > TEXT_LIMITS.pages) throw new DocumentError('INVALID_PAGES');
  const seen = new Set<number>();
  let chars = 0;
  let bytes = 0;
  for (const page of pages) {
    if (!Number.isInteger(page.page) || page.page < 1 || page.page > TEXT_LIMITS.pages || seen.has(page.page)) {
      throw new DocumentError('INVALID_PAGES');
    }
    if (!['text', 'ocr', 'edited'].includes(page.method)) throw new DocumentError('INVALID_PAGES');
    if (page.text.includes('\0')) throw new DocumentError('BINARY_TEXT');
    seen.add(page.page);
    chars += page.text.length;
    bytes += utf8Bytes(page.text);
  }
  if (chars > TEXT_LIMITS.chars || bytes > TEXT_LIMITS.bytes) throw new DocumentError('TEXT_LIMIT_EXCEEDED');
}

export function selectPages(pages: readonly DocumentPage[], selected: readonly number[]): DocumentPage[] {
  if (!selected.length || new Set(selected).size !== selected.length) throw new DocumentError('INVALID_SELECTION');
  validatePages(pages);
  const lookup = new Map(pages.map((page) => [page.page, page]));
  return [...selected].sort((left, right) => left - right).map((number) => {
    const page = lookup.get(number);
    if (!page) throw new DocumentError('PAGE_NOT_READY');
    return { ...page };
  });
}
