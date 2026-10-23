import { DocumentService } from '../services/document-service';
import { RagIndexService, type RagIndexClient, type RagIndexConsent } from '../services/rag-index-service';
import { cloneDocument, type DocumentStore, type LocalDocument, type SelectedContent } from '../types/document.types';
import type { RagChunkBatch } from '../../../../../backend/src/features/rag/rag.types';

export function ragUiFixture() {
  const document: LocalDocument = {
    id: 'document-synthetic', ownerId: 'owner-a', name: 'Lecture notes', version: 1, revision: 1,
    kind: 'pdf', status: 'ready', pageCount: 2, nextPage: 3, createdAt: 1, updatedAt: 1,
    pages: [{ page: 1, text: 'Content page one', method: 'ocr' }, { page: 2, text: 'Content page two', method: 'ocr' }],
  };
  const saved = new Map([[document.id, cloneDocument(document)]]);
  const session = { ownerId: 'owner-a', isCurrent: () => true };
  const store: DocumentStore = {
    list: async (owner) => [...saved.values()].filter((doc) => doc.ownerId === owner).map(cloneDocument),
    get: async (owner, id) => saved.get(id)?.ownerId === owner ? cloneDocument(saved.get(id)!) : null,
    insert: async (doc) => { saved.set(doc.id, cloneDocument(doc)); },
    replace: async (doc, revision) => {
      if (saved.get(doc.id)?.revision !== revision || saved.get(doc.id)?.ownerId !== doc.ownerId) return false;
      saved.set(doc.id, cloneDocument(doc)); return true;
    },
    delete: async (owner, id) => { if (saved.get(id)?.ownerId === owner) saved.delete(id); },
    deleteAll: async (owner) => { for (const [id, doc] of saved) if (doc.ownerId === owner) saved.delete(id); },
  };
  let now = Date.now();
  const documents = new DocumentService({ store, session, createId: () => 'another-document', now: () => now });
  const submit = jest.fn(async (_batch: RagChunkBatch, _signal: AbortSignal): Promise<Awaited<ReturnType<RagIndexClient['submit']>>> => ({ status: 'ready', expiresAt: now + 60_000 }));
  const status = jest.fn(async (_ref: { documentId: string; version: number }, _signal: AbortSignal): Promise<Awaited<ReturnType<RagIndexClient['status']>>> => ({ status: 'ready', expiresAt: now + 60_000 }));
  const remove = jest.fn(async (_ref: { documentId: string }, _signal: AbortSignal) => {});
  const index = new RagIndexService({ documents, session, client: { submit, status, remove }, sha256: async () => 'a'.repeat(64), now: () => now });
  const requestConsent = jest.fn(async (content: SelectedContent): Promise<RagIndexConsent | null> => ({
    id: 'synthetic-consent', ownerId: session.ownerId, documentId: content.documentId, version: content.version,
    pages: content.pages.map((page) => page.page), expiresAt: now + 60_000,
  }));
  return { documents, document, index, tools: { service: index, requestConsent }, requestConsent, submit, status, remove, saved,
    expire: () => { now += 120_000; } };
}
