import { DocumentService } from '../services/document-service';
import { documentFixture, session } from './fixtures';

describe('durable local page selection', () => {
  let fixture: ReturnType<typeof documentFixture>;
  beforeEach(() => { fixture = documentFixture(); });
  afterEach(() => fixture.close());

  it('persists without changing content version and restores through a new service', async () => {
    const doc = await fixture.service.importText('Notes', 'Original text');
    const saved = await fixture.service.savePageSelection(doc.id, 1, [1], 1);
    expect(saved.version).toBe(1);
    expect(saved.revision).toBe(2);
    const reopened = new DocumentService({ store: fixture.store, session: session('owner-a'), createId: () => 'unused', now: () => 100 });
    expect((await reopened.read(doc.id)).savedPageSelection).toEqual({ version: 1, pages: [1] });
    saved.savedPageSelection!.pages.push(2);
    expect((await reopened.read(doc.id)).savedPageSelection!.pages).toEqual([1]);
    await reopened.savePageSelection(doc.id, 1, [], 2);
    expect((await reopened.read(doc.id)).savedPageSelection).toBeUndefined();
  });

  it('invalidates saved pages atomically when the canonical content changes', async () => {
    const doc = await fixture.service.importText('Notes', 'Original');
    await fixture.service.savePageSelection(doc.id, 1, [1], 1);
    await fixture.service.editPage(doc.id, 1, 1, 'New text');
    const changed = await fixture.service.read(doc.id);
    expect(changed.version).toBe(2);
    expect(changed.savedPageSelection).toBeUndefined();
    await expect(fixture.service.savePageSelection(doc.id, 1, [1], changed.revision)).rejects.toThrow('DOCUMENT_VERSION_CHANGED');
  });

  it('rejects stale writes, missing/duplicate/empty pages and other owners', async () => {
    const doc = await fixture.service.importText('Notes', 'Original');
    await fixture.service.savePageSelection(doc.id, 1, [1], 1);
    await expect(fixture.service.savePageSelection(doc.id, 1, [], 1)).rejects.toThrow('DOCUMENT_CHANGED');
    await expect(fixture.service.savePageSelection(doc.id, 1, [2], 2)).rejects.toThrow('PAGE_NOT_READY');
    await expect(fixture.service.savePageSelection(doc.id, 1, [1, 1], 2)).rejects.toThrow('INVALID_SELECTION');
    const other = new DocumentService({ store: fixture.store, session: session('other'), createId: () => 'unused', now: () => 100 });
    await expect(other.savePageSelection(doc.id, 1, [1], 2)).rejects.toThrow('DOCUMENT_NOT_FOUND');
    const empty = await fixture.service.editPage(doc.id, 1, 1, '');
    await expect(fixture.service.savePageSelection(doc.id, 2, [1], empty.revision)).rejects.toThrow('EMPTY_TEXT');
  });
});
