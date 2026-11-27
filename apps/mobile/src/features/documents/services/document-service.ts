import {
  DocumentError,
  cloneDocument,
  requireDocumentSession,
  type DocumentSession,
  type DocumentStore,
  type LocalDocument,
  type SelectedContent,
} from '../types/document.types';
import { ingestText, normalizeDocumentText, selectPages, validatePages, validateDocumentText } from './text-ingestion';
import { validateEditorDrafts } from './document-editor-draft';

export interface DocumentServiceOptions {
  store: DocumentStore;
  session: DocumentSession;
  createId(): string;
  now(): number;
}

/** Local-only operations. No upload, provider calls or remote deletion claims. */
export class DocumentService {
  constructor(private readonly options: DocumentServiceOptions) {}

  async list(): Promise<LocalDocument[]> {
    this.check();
    const documents = await this.options.store.list(this.options.session.ownerId);
    this.check();
    return documents.filter((document) => document.ownerId === this.options.session.ownerId).map(cloneDocument);
  }

  async read(id: string): Promise<LocalDocument> {
    this.check();
    const document = await this.options.store.get(this.options.session.ownerId, id);
    this.check();
    if (!document || document.ownerId !== this.options.session.ownerId) throw new DocumentError('DOCUMENT_NOT_FOUND');
    return cloneDocument(document);
  }

  async importText(name: string, text: string, kind: 'text' | 'markdown' = 'text'): Promise<LocalDocument> {
    this.check();
    this.validateName(name);
    const pages = ingestText(text);
    const now = this.options.now();
    const document: LocalDocument = {
      id: this.options.createId(), ownerId: this.options.session.ownerId,
      name: name.trim(), kind, version: 1, revision: 1,
      status: 'ready', pages, pageCount: 1, nextPage: 2,
      createdAt: now, updatedAt: now,
    };
    if (!document.id) throw new DocumentError('INVALID_DOCUMENT_ID');
    await this.options.store.insert(document);
    this.check();
    return cloneDocument(document);
  }

  async saveEditorDraft(id: string, version: number, page: number, text: string, expectedRevision?: number): Promise<LocalDocument> {
    const document = await this.read(id);
    if (document.version !== version) throw new DocumentError('DOCUMENT_VERSION_CHANGED');
    if (expectedRevision !== undefined && document.revision !== expectedRevision) throw new DocumentError('DOCUMENT_CHANGED');
    if (document.status === 'processing') throw new DocumentError('DOCUMENT_BUSY');
    if (!document.pages.some((item) => item.page === page)) throw new DocumentError('PAGE_NOT_READY');
    const editorDrafts = [...(document.editorDrafts ?? []).filter((draft) => draft.page !== page),
      { page, baseVersion: version, text, savedAt: this.options.now() }].sort((a, b) => a.page - b.page);
    validateEditorDrafts(editorDrafts, document.pages.map((item) => item.page), version);
    return this.replace(document, { editorDrafts });
  }

  async savePageSelection(id: string, version: number, numbers: readonly number[], expectedRevision: number): Promise<LocalDocument> {
    const document = await this.read(id);
    if (document.version !== version) throw new DocumentError('DOCUMENT_VERSION_CHANGED');
    if (document.revision !== expectedRevision) throw new DocumentError('DOCUMENT_CHANGED');
    if (document.status === 'processing') throw new DocumentError('DOCUMENT_BUSY');
    const pages = numbers.length ? selectPages(document.pages, numbers).map((page) => page.page).sort((a, b) => a - b) : [];
    if (pages.some((number) => !document.pages.find((page) => page.page === number)?.text.trim())) throw new DocumentError('EMPTY_TEXT');
    return this.replace(document, { savedPageSelection: pages.length ? { version, pages } : undefined });
  }

  async discardEditorDraft(id: string, page: number, expectedRevision?: number): Promise<LocalDocument> {
    const document = await this.read(id);
    if (expectedRevision !== undefined && document.revision !== expectedRevision) throw new DocumentError('DOCUMENT_CHANGED');
    if (document.status === 'processing') throw new DocumentError('DOCUMENT_BUSY');
    const drafts = (document.editorDrafts ?? []).filter((draft) => draft.page !== page);
    if (drafts.length === (document.editorDrafts?.length ?? 0)) return document;
    return this.replace(document, { editorDrafts: drafts.length ? drafts : undefined });
  }

  async editPage(id: string, version: number, number: number, text: string,
    options?: { expectedRevision?: number; consumeEditorDraft?: boolean }): Promise<LocalDocument> {
    options = options ? { ...options } : undefined;
    const document = await this.read(id);
    if (document.version !== version) throw new DocumentError('DOCUMENT_VERSION_CHANGED');
    if (options?.consumeEditorDraft && (!Number.isSafeInteger(options.expectedRevision) || options.expectedRevision! < 1)) throw new DocumentError('INVALID_REVISION');
    if (options?.expectedRevision !== undefined && document.revision !== options.expectedRevision) throw new DocumentError('DOCUMENT_CHANGED');
    if (document.status === 'processing') throw new DocumentError('DOCUMENT_BUSY');
    const index = document.pages.findIndex((page) => page.page === number);
    if (index < 0) throw new DocumentError('PAGE_NOT_READY');
    const normalized = normalizeDocumentText(text);
    // Empty pages are allowed when correcting OCR; selected content must remain nonempty.
    const pages = document.pages.map((page, offset) => offset === index ? { ...page, text: normalized, method: 'edited' as const } : page);
    validatePages(pages);
    const drafts = options?.consumeEditorDraft ? (document.editorDrafts ?? []).filter((draft) => draft.page !== number) : document.editorDrafts ?? [];
    return this.replace(document, {
      pages, version: version + 1, savedPageSelection: undefined, editorDrafts: drafts.length ? drafts : undefined,
      // An edit changes the text budget, so a document blocked by the total limit may resume again.
      ...(document.errorCode === 'TEXT_LIMIT_EXCEEDED' ? { errorCode: undefined } : {}),
    });
  }

  private async replace(document: LocalDocument, changes: Partial<LocalDocument>): Promise<LocalDocument> {
    const next = { ...document, ...changes, revision: document.revision + 1, updatedAt: this.options.now() };
    this.check();
    if (!await this.options.store.replace(next, document.revision)) throw new DocumentError('DOCUMENT_CHANGED');
    this.check();
    return cloneDocument(next);
  }

  async select(id: string, version: number, numbers: readonly number[]): Promise<SelectedContent> {
    const document = await this.read(id);
    if (document.version !== version) throw new DocumentError('DOCUMENT_VERSION_CHANGED');
    const pages = selectPages(document.pages, numbers);
    const text = pages.map((page) => page.text).join('\n\n');
    validateDocumentText(text);
    return { documentId: id, version, pages, text };
  }

  async delete(id: string): Promise<void> {
    this.check();
    await this.options.store.delete(this.options.session.ownerId, id);
    this.check();
  }

  async deleteAll(): Promise<void> {
    this.check();
    await this.options.store.deleteAll(this.options.session.ownerId);
    this.check();
  }

  /** Cold-start recovery marks partial work honestly; it does not schedule or upload. */
  async recover(): Promise<number> {
    const documents = await this.list();
    let recovered = 0;
    for (const document of documents) {
      if (document.status !== 'processing') continue;
      this.check();
      // Interrupted between the last page checkpoint and the final status write: every page is
      // already saved, so the document is complete. Marking it partial would hide it from the
      // library and demand the original file only to flip the status.
      const complete = document.pages.length === document.pageCount && document.nextPage === document.pageCount + 1;
      const next: LocalDocument = {
        ...document, status: complete ? 'ready' : document.pages.length ? 'partial' : 'paused',
        errorCode: complete ? undefined : 'PROCESS_INTERRUPTED', revision: document.revision + 1, updatedAt: this.options.now(),
      };
      if (await this.options.store.replace(next, document.revision)) recovered += 1;
      this.check();
    }
    return recovered;
  }

  private check(): void {
    requireDocumentSession(this.options.session);
  }

  private validateName(name: string): void {
    if (!name.trim() || name.length > 200 || /[\u0000-\u001f]/.test(name)) throw new DocumentError('INVALID_DOCUMENT_NAME');
  }
}
