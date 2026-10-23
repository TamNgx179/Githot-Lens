import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentService } from '../services/document-service';
import { DOCUMENT_SCHEMA_V1, DocumentSqliteStore, type FeatureSqliteConnection } from '../storage/document-sqlite-store';
import type { LocalDocument } from '../types/document.types';
import { session } from './fixtures';

describe('durable page correction drafts', () => {
  let sqlite: DatabaseSync;
  let directory: string;
  let path: string;
  let store: DocumentSqliteStore;
  let service: DocumentService;
  let identity: ReturnType<typeof session>;
  const original: LocalDocument = {
    id: 'editor-document', ownerId: 'owner-a', name: 'Two pages', kind: 'pdf', version: 1, revision: 1,
    status: 'ready', pageCount: 2, nextPage: 3, createdAt: 1, updatedAt: 1,
    pages: [{ page: 1, text: 'Original one', method: 'ocr' }, { page: 2, text: 'Original two', method: 'ocr' }],
  };
  function open() {
    sqlite = new DatabaseSync(path); sqlite.exec(DOCUMENT_SCHEMA_V1);
    const connection: FeatureSqliteConnection = {
      runAsync: async (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...args).changes) }),
      getFirstAsync: async <T>(sql: string, ...args: (string | number | null)[]) => (sqlite.prepare(sql).get(...args) as T | undefined) ?? null,
      getAllAsync: async <T>(sql: string, ...args: (string | number | null)[]) => sqlite.prepare(sql).all(...args) as T[],
    };
    store = new DocumentSqliteStore(connection);
    service = new DocumentService({ store, session: identity, createId: () => 'unused-document', now: () => 1000 });
  }
  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'lens-page-draft-')); path = join(directory, 'documents.sqlite');
    identity = session(); open(); await store.insert(original);
  });
  afterEach(() => { sqlite.close(); unlinkSync(path); rmdirSync(directory); });

  it('restores exact saved correction text after closing and reopening the SQLite file', async () => {
    const text = '\uFEFFBản sửa\r\n  Giữ khoảng trắng <b>literal</b>';
    const saved = await service.saveEditorDraft(original.id, 1, 1, text, 1);
    expect(saved.version).toBe(1); expect(saved.pages[0].text).toBe('Original one');
    sqlite.close(); open();
    expect((await service.read(original.id)).editorDrafts).toEqual([{ page: 1, baseVersion: 1, text, savedAt: 1000 }]);
    expect((await service.select(original.id, 1, [1])).text).toBe('Original one');
  });

  it('applies a correction and consumes only that page draft in one conditional write', async () => {
    await service.saveEditorDraft(original.id, 1, 1, 'Changed one');
    const saved = await service.saveEditorDraft(original.id, 1, 2, 'Changed two');
    const applied = await service.editPage(original.id, 1, 1, 'Changed one', { expectedRevision: saved.revision, consumeEditorDraft: true });
    expect(applied.version).toBe(2); expect(applied.pages[0]).toMatchObject({ text: 'Changed one', method: 'edited' });
    expect(applied.editorDrafts).toEqual([{ page: 2, baseVersion: 1, text: 'Changed two', savedAt: 1000 }]);
    await expect(service.saveEditorDraft(original.id, 1, 2, 'Outdated edit')).rejects.toThrow('DOCUMENT_VERSION_CHANGED');
  });

  it('preserves a draft as stale when another caller changes the canonical page', async () => {
    await service.saveEditorDraft(original.id, 1, 1, 'My saved draft');
    const changed = await service.editPage(original.id, 1, 1, 'Changed elsewhere');
    expect(changed.editorDrafts?.[0]).toMatchObject({ baseVersion: 1, text: 'My saved draft' });
    await expect(service.editPage(original.id, 1, 1, 'My saved draft', { consumeEditorDraft: true })).rejects.toThrow('DOCUMENT_VERSION_CHANGED');
    expect((await service.read(original.id)).pages[0].text).toBe('Changed elsewhere');
  });

  it('rejects stale save/apply/discard revisions without removing a newer draft', async () => {
    const first = await service.saveEditorDraft(original.id, 1, 1, 'First');
    await service.saveEditorDraft(original.id, 1, 1, 'Latest', first.revision);
    await expect(service.saveEditorDraft(original.id, 1, 1, 'Outdated', first.revision)).rejects.toThrow('DOCUMENT_CHANGED');
    await expect(service.discardEditorDraft(original.id, 1, first.revision)).rejects.toThrow('DOCUMENT_CHANGED');
    await expect(service.editPage(original.id, 1, 1, 'Outdated', { expectedRevision: first.revision, consumeEditorDraft: true })).rejects.toThrow('DOCUMENT_CHANGED');
    expect((await service.read(original.id)).editorDrafts?.[0].text).toBe('Latest');
  });

  it('keeps empty correction drafts and discards them without changing the page version or text', async () => {
    const saved = await service.saveEditorDraft(original.id, 1, 1, '');
    expect(saved.editorDrafts?.[0].text).toBe('');
    const removed = await service.discardEditorDraft(original.id, 1, saved.revision);
    expect(removed.editorDrafts).toBeUndefined(); expect(removed.version).toBe(1); expect(removed.pages).toEqual(original.pages);
  });

  it('enforces the total draft budget without deleting earlier page drafts', async () => {
    await service.saveEditorDraft(original.id, 1, 1, 'a'.repeat(30_000));
    await expect(service.saveEditorDraft(original.id, 1, 2, 'b'.repeat(20_001))).rejects.toThrow('EDITOR_DRAFT_LIMIT');
    expect((await service.read(original.id)).editorDrafts).toHaveLength(1);
    await expect(service.saveEditorDraft(original.id, 1, 2, '\0')).rejects.toThrow('BINARY_TEXT');
    await expect(service.saveEditorDraft(original.id, 1, 3, 'Unavailable page')).rejects.toThrow('PAGE_NOT_READY');
  });

  it('does not leak draft snapshots or let another owner access them', async () => {
    const saved = await service.saveEditorDraft(original.id, 1, 1, 'Private correction');
    saved.editorDrafts![0].text = 'Mutated returned object';
    const other = new DocumentService({ store, session: session('owner-b'), createId: () => 'unused', now: () => 1000 });
    await expect(other.saveEditorDraft(original.id, 1, 1, 'Other owner')).rejects.toThrow('DOCUMENT_NOT_FOUND');
    await expect(other.read(original.id)).rejects.toThrow('DOCUMENT_NOT_FOUND');
    expect((await service.read(original.id)).editorDrafts?.[0].text).toBe('Private correction');
    identity.invalidate(); await expect(service.discardEditorDraft(original.id, 1)).rejects.toThrow('SESSION_CHANGED');
  });

  it('never resurrects a deleted record when a draft save finishes late', async () => {
    const replace = store.replace.bind(store);
    jest.spyOn(store, 'replace').mockImplementationOnce(async (document, revision) => {
      await store.delete(identity.ownerId, document.id); return replace(document, revision);
    });
    await expect(service.saveEditorDraft(original.id, 1, 1, 'Late save')).rejects.toThrow('DOCUMENT_CHANGED');
    expect(await store.get(identity.ownerId, original.id)).toBeNull();
  });

  it('deletes drafts together with their owning document/account data', async () => {
    await service.saveEditorDraft(original.id, 1, 1, 'Draft');
    await service.delete(original.id); expect(await store.get(identity.ownerId, original.id)).toBeNull();
    await store.insert(original); await service.saveEditorDraft(original.id, 1, 2, 'Another draft');
    await service.deleteAll(); expect(await store.list(identity.ownerId)).toEqual([]);
  });
});
