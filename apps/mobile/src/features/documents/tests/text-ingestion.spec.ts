import { ingestText, normalizeDocumentText, selectPages, utf8Bytes, validatePages } from '../services/text-ingestion';

describe('local text ingestion', () => {
  it('normalizes a leading BOM and Windows/Mac newlines without executing Markdown', () => {
    const pages = ingestText('\uFEFF# Title\r\n<script>unsafe()</script>\r![remote](https://example.test/a)');
    expect(pages).toEqual([{ page: 1, method: 'text', text: '# Title\n<script>unsafe()</script>\n![remote](https://example.test/a)' }]);
  });

  it.each(['', ' ', '\n\t'])('rejects empty or whitespace-only input', (text) => {
    expect(() => ingestText(text)).toThrow('EMPTY_TEXT');
  });

  it('rejects embedded NUL as binary text', () => {
    expect(() => ingestText('abc\0def')).toThrow('BINARY_TEXT');
  });

  it('accepts the 50k boundary and rejects 50,001 before normalization', () => {
    expect(ingestText('x'.repeat(50_000))[0].text.length).toBe(50_000);
    expect(() => ingestText('x'.repeat(50_001))).toThrow('TEXT_LIMIT_EXCEEDED');
    expect(() => ingestText('\uFEFF' + 'x'.repeat(50_000))).toThrow('TEXT_LIMIT_EXCEEDED');
  });

  it.each(['ASCII', 'Tiếng Việt', '😀', '\ud800', '\udc00', 'a😀bé'])('counts UTF-8 bytes like the platform encoder for %s', (text) => {
    expect(utf8Bytes(text)).toBe(Buffer.byteLength(text, 'utf8'));
  });

  it('does not remove an internal BOM or change whitespace', () => {
    expect(normalizeDocumentText('a\uFEFF  b\n\n')).toBe('a\uFEFF  b\n\n');
  });

  it('selects original page numbers, sorts selection and clones pages', () => {
    const pages = [{ page: 4, text: 'four', method: 'ocr' as const }, { page: 2, text: 'two', method: 'text' as const }];
    const selected = selectPages(pages, [4, 2]);
    expect(selected.map((page) => page.page)).toEqual([2, 4]);
    selected[0].text = 'changed';
    expect(pages[1].text).toBe('two');
  });

  it('rejects duplicate, empty or missing selections', () => {
    const pages = ingestText('content');
    expect(() => selectPages(pages, [])).toThrow('INVALID_SELECTION');
    expect(() => selectPages(pages, [1, 1])).toThrow('INVALID_SELECTION');
    expect(() => selectPages(pages, [2])).toThrow('PAGE_NOT_READY');
  });

  it.each([0, -1, 51, 1.5, NaN])('rejects invalid source page %s', (page) => {
    expect(() => validatePages([{ page, text: 'x', method: 'ocr' }])).toThrow('INVALID_PAGES');
  });

  it('enforces aggregate text limits across pages, including empty pages', () => {
    expect(() => validatePages([{ page: 1, text: 'x'.repeat(25_000), method: 'text' }, { page: 2, text: 'x'.repeat(25_001), method: 'text' }])).toThrow('TEXT_LIMIT_EXCEEDED');
    expect(() => validatePages([{ page: 1, text: '', method: 'ocr' }])).not.toThrow();
  });
});
