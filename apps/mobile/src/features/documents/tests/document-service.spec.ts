import { DocumentService } from '../services/document-service';
import { documentFixture, session } from './fixtures';

describe('local document service', () => {
  let fixture: ReturnType<typeof documentFixture>;
  beforeEach(() => { fixture = documentFixture(); });
  afterEach(() => { fixture.close(); });

  it('imports, persists and reads text with an immutable owner identity', async () => {
    const document = await fixture.service.importText(' Notes ', 'first\r\nsecond');
    expect(document.name).toBe('Notes');
    expect(document.ownerId).toBe('owner-a');
    expect(document.status).toBe('ready');
    expect((await fixture.service.read(document.id)).pages[0].text).toBe('first\nsecond');
    expect(await fixture.service.list()).toHaveLength(1);
  });

  it('corrects a page and invalidates the previous document version', async () => {
    const document = await fixture.service.importText('Notes', 'old');
    const corrected = await fixture.service.editPage(document.id, 1, 1, 'new');
    expect(corrected.version).toBe(2);
    expect(corrected.revision).toBe(2);
    expect(corrected.pages[0].method).toBe('edited');
    await expect(fixture.service.select(document.id, 1, [1])).rejects.toThrow('DOCUMENT_VERSION_CHANGED');
    expect((await fixture.service.select(document.id, 2, [1])).text).toBe('new');
  });

  it('rejects a stale edit and leaves the last saved text unchanged', async () => {
    const document = await fixture.service.importText('Notes', 'old');
    await fixture.service.editPage(document.id, 1, 1, 'new');
    await expect(fixture.service.editPage(document.id, 1, 1, 'stale')).rejects.toThrow('DOCUMENT_VERSION_CHANGED');
    expect((await fixture.service.read(document.id)).pages[0].text).toBe('new');
  });

  it('allows empty corrections but will not select empty content for AI', async () => {
    const document = await fixture.service.importText('Notes', 'old');
    await fixture.service.editPage(document.id, 1, 1, '');
    await expect(fixture.service.select(document.id, 2, [1])).rejects.toThrow('EMPTY_TEXT');
  });

  it('does not let another owner read or delete the document', async () => {
    const document = await fixture.service.importText('Private notes', 'synthetic fixture');
    const other = new DocumentService({ store: fixture.store, session: session('owner-b'), createId: () => 'other', now: () => 1000 });
    await expect(other.read(document.id)).rejects.toThrow('DOCUMENT_NOT_FOUND');
    await other.delete(document.id);
    expect(await other.list()).toEqual([]);
    expect(await fixture.service.read(document.id)).toBeDefined();
  });

  it('stops reading and importing after session invalidation', async () => {
    const document = await fixture.service.importText('Notes', 'content');
    fixture.identity.invalidate();
    await expect(fixture.service.read(document.id)).rejects.toThrow('SESSION_CHANGED');
    await expect(fixture.service.importText('Other', 'text')).rejects.toThrow('SESSION_CHANGED');
  });

  it('returns independent snapshots and deletes only the local document', async () => {
    const document = await fixture.service.importText('Notes', 'content');
    document.pages[0].text = 'external mutation';
    expect((await fixture.service.read(document.id)).pages[0].text).toBe('content');
    await fixture.service.delete(document.id);
    await expect(fixture.service.read(document.id)).rejects.toThrow('DOCUMENT_NOT_FOUND');
  });

  it('rejects invalid names, oversized edits and missing pages before saving', async () => {
    await expect(fixture.service.importText('', 'text')).rejects.toThrow('INVALID_DOCUMENT_NAME');
    await expect(fixture.service.importText('bad\nname', 'text')).rejects.toThrow('INVALID_DOCUMENT_NAME');
    const document = await fixture.service.importText('Notes', 'content');
    await expect(fixture.service.editPage(document.id, 1, 2, 'text')).rejects.toThrow('PAGE_NOT_READY');
    await expect(fixture.service.editPage(document.id, 1, 1, 'x'.repeat(50_001))).rejects.toThrow('TEXT_LIMIT_EXCEEDED');
    expect((await fixture.service.read(document.id)).version).toBe(1);
  });

  it('cold-start recovery completes a document whose every page was saved before the interruption', async () => {
    const pages = [1, 2].map((page) => ({ page, text: `Page ${page}`, method: 'ocr' as const }));
    const base = { ownerId: 'owner-a', name: 'Scan', kind: 'pdf' as const, version: 3, revision: 4, status: 'processing' as const,
      pageCount: 2, sourceChecksum: 'a'.repeat(64), createdAt: 1, updatedAt: 1 };
    // Killed after the last page checkpoint but before the final `ready` write.
    await fixture.store.insert({ ...base, id: 'complete', pages, nextPage: 3 });
    // Killed between pages: still needs the original file to continue.
    await fixture.store.insert({ ...base, id: 'halfway', pages: pages.slice(0, 1), nextPage: 2 });
    expect(await fixture.service.recover()).toBe(2);
    const complete = await fixture.service.read('complete');
    expect(complete).toMatchObject({ status: 'ready', version: 3, revision: 5, pages });
    expect(complete.errorCode).toBeUndefined();
    expect(await fixture.service.read('halfway')).toMatchObject({ status: 'partial', errorCode: 'PROCESS_INTERRUPTED' });
    // The recovered document is usable without re-picking the file.
    expect((await fixture.service.select('complete', 3, [1, 2])).text).toBe('Page 1\n\nPage 2');
  });
});
