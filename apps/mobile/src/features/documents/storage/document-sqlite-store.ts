import { DocumentError, type DocumentStore, type LocalDocument } from '../types/document.types';
import { validatePages } from '../services/text-ingestion';
import { validateEditorDrafts } from '../services/document-editor-draft';

/** Compatible subset of expo-sqlite; root owns connection and migration registration. */
export interface FeatureSqliteConnection {
  runAsync(sql: string, ...parameters: (string | number | null)[]): Promise<{ changes: number }>;
  getFirstAsync<T>(sql: string, ...parameters: (string | number | null)[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...parameters: (string | number | null)[]): Promise<T[]>;
}

export const DOCUMENT_SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS thanh_documents (
  owner_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, document_id)
);
CREATE INDEX IF NOT EXISTS thanh_documents_recent
  ON thanh_documents(owner_id, updated_at DESC);
`;

type Row = { payload: string; revision: number };
const MAX_DOCUMENTS = 200;
const MAX_PAYLOAD_CHARS = 400_000;

/** JSON payload keeps content in feature storage; all SQL keys are owner-scoped. */
export class DocumentSqliteStore implements DocumentStore {
  constructor(private readonly db: FeatureSqliteConnection) {}

  async list(ownerId: string): Promise<LocalDocument[]> {
    const rows = await this.db.getAllAsync<Row>(
      'SELECT payload, revision FROM thanh_documents WHERE owner_id=? ORDER BY updated_at DESC, document_id LIMIT ?',
      ownerId, MAX_DOCUMENTS + 1,
    );
    if (rows.length > MAX_DOCUMENTS) throw new DocumentError('LOCAL_DOCUMENT_LIMIT');
    // One unreadable row must not hide the whole library or block cold-start recovery;
    // get() stays strict and reports CORRUPT_DOCUMENT for that ID.
    const documents: LocalDocument[] = [];
    for (const row of rows) {
      try { documents.push(this.decode(row, ownerId)); } catch { /* skipped */ }
    }
    return documents;
  }

  async get(ownerId: string, id: string): Promise<LocalDocument | null> {
    const row = await this.db.getFirstAsync<Row>(
      'SELECT payload, revision FROM thanh_documents WHERE owner_id=? AND document_id=?', ownerId, id,
    );
    const document = row ? this.decode(row, ownerId) : null;
    if (document && document.id !== id) throw new DocumentError('CORRUPT_DOCUMENT');
    return document;
  }

  async insert(document: LocalDocument): Promise<void> {
    const payload = this.encode(document);
    try {
      const result = await this.db.runAsync(
        'INSERT INTO thanh_documents(owner_id, document_id, revision, updated_at, payload) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM thanh_documents WHERE owner_id=?) < ?',
        document.ownerId, document.id, document.revision, document.updatedAt, payload, document.ownerId, MAX_DOCUMENTS,
      );
      if (result.changes !== 1) throw new DocumentError('LOCAL_DOCUMENT_LIMIT');
    } catch (error) {
      throw error instanceof DocumentError ? error : new DocumentError('DOCUMENT_SAVE_FAILED');
    }
  }

  async replace(document: LocalDocument, expectedRevision: number): Promise<boolean> {
    if (!Number.isSafeInteger(expectedRevision) || document.revision !== expectedRevision + 1) throw new DocumentError('INVALID_REVISION');
    const payload = this.encode(document);
    const result = await this.db.runAsync(
      'UPDATE thanh_documents SET revision=?, updated_at=?, payload=? WHERE owner_id=? AND document_id=? AND revision=?',
      document.revision, document.updatedAt, payload, document.ownerId, document.id, expectedRevision,
    );
    return result.changes === 1;
  }

  async delete(ownerId: string, id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM thanh_documents WHERE owner_id=? AND document_id=?', ownerId, id);
  }

  async deleteAll(ownerId: string): Promise<void> {
    await this.db.runAsync('DELETE FROM thanh_documents WHERE owner_id=?', ownerId);
  }

  private encode(document: LocalDocument): string {
    this.validate(document, document.ownerId);
    const payload = JSON.stringify(document);
    if (payload.length > MAX_PAYLOAD_CHARS) throw new DocumentError('TEXT_LIMIT_EXCEEDED');
    return payload;
  }

  private decode(row: Row, ownerId: string): LocalDocument {
    try {
      if (typeof row.payload !== 'string' || row.payload.length > MAX_PAYLOAD_CHARS) throw new Error();
      const document = JSON.parse(row.payload) as LocalDocument;
      this.validate(document, ownerId);
      if (document.revision !== row.revision) throw new Error();
      return document;
    } catch { throw new DocumentError('CORRUPT_DOCUMENT'); }
  }

  private validate(document: LocalDocument, ownerId: string): void {
    if (!document || !ownerId || ownerId.length > 200 || document.ownerId !== ownerId || typeof document.id !== 'string' || !document.id || document.id.length > 200 ||
      typeof document.name !== 'string' || !document.name.trim() || document.name.length > 200 ||
      !['text', 'markdown', 'pdf', 'image'].includes(document.kind) ||
      !['ready', 'processing', 'paused', 'partial', 'failed'].includes(document.status) ||
      !Number.isSafeInteger(document.revision) || document.revision < 1 ||
      !Number.isSafeInteger(document.version) || document.version < 1 ||
      !Number.isFinite(document.createdAt) || !Number.isFinite(document.updatedAt) ||
      !Number.isInteger(document.pageCount) || document.pageCount < 1 || document.pageCount > 50 ||
      !Number.isInteger(document.nextPage) || document.nextPage < 1 || document.nextPage > document.pageCount + 1 ||
      !Array.isArray(document.pages)) throw new DocumentError('INVALID_DOCUMENT');
    if (document.pages.length) validatePages(document.pages);
    if (document.pages.some((page) => page.page > document.pageCount || typeof page.text !== 'string')) throw new DocumentError('INVALID_DOCUMENT');
    if (document.editorDrafts !== undefined) validateEditorDrafts(document.editorDrafts, document.pages.map((page) => page.page), document.version);
    if (document.savedPageSelection !== undefined) {
      const selection = document.savedPageSelection;
      if (!selection || selection.version !== document.version || !Array.isArray(selection.pages) ||
        selection.pages.length < 1 || selection.pages.length > 50 || new Set(selection.pages).size !== selection.pages.length ||
        selection.pages.some((number) => !Number.isSafeInteger(number) || !document.pages.some((page) => page.page === number && page.text.trim()))) {
        throw new DocumentError('INVALID_PAGE_SELECTION');
      }
    }
    if (document.sourceChecksum !== undefined && !/^[a-f0-9]{64}$/.test(document.sourceChecksum)) throw new DocumentError('INVALID_CHECKSUM');
    if (document.status === 'ready' && (document.pages.length !== document.pageCount || document.nextPage !== document.pageCount + 1)) {
      throw new DocumentError('INCOMPLETE_DOCUMENT');
    }
  }
}
