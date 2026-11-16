import type { EmbeddingProvider } from '../ai/ai.types.js';
import { retrieve, type RagQuery } from './rag-index.js';
import type { RagIndexStore } from './rag-index.store.js';
import type { RagRetrieval } from './rag.types.js';

export type RagIndexStatus =
  | { status: 'ready'; chunkCount: number; embeddingModel: string; expiresAt: string }
  /** Missing, expired, other owner or superseded version all look the same (no existence oracle). */
  | { status: 'missing' };

/** Index status for one owner/document/version; reads never revive an expired index. */
export async function ragIndexStatus(store: RagIndexStore, ownerId: string, documentId: string, version: number, now = new Date()): Promise<RagIndexStatus> {
  const index = await store.find(ownerId, documentId, version);
  if (!index || index.ownerId !== ownerId || index.expiresAt <= now) return { status: 'missing' };
  return { status: 'ready', chunkCount: index.entries.length, embeddingModel: index.embeddingModel, expiresAt: index.expiresAt.toISOString() };
}

/**
 * RagRetriever (Phát → Thanh contract): context + citation allowlist for exactly one
 * owner/document/version. Chat orchestration and source UI stay with Thanh; the chat backend must
 * validate model citations with `checkCitations` against the returned allowlist.
 */
export class RagRetriever {
  constructor(private readonly store: RagIndexStore, private readonly embedder: EmbeddingProvider, private readonly now: () => Date = () => new Date()) {}

  status(ownerId: string, documentId: string, version: number) {
    return ragIndexStatus(this.store, ownerId, documentId, version, this.now());
  }

  async retrieve(query: RagQuery, signal: AbortSignal): Promise<RagRetrieval> {
    return retrieve(await this.store.find(query.ownerId, query.documentId, query.version), query, this.embedder, signal, this.now());
  }
}

/**
 * Worker-side physical cleanup (week 5). The Mongo TTL monitor already removes expired documents, but
 * it gives no evidence and never removes indexes orphaned by an embedding-model change. Runs only under
 * the worker singleton; reads stay safe without it because every read checks expiresAt and the model.
 */
export async function sweepRagIndexes(store: Pick<RagIndexStore, 'sweep'>, embedder: Pick<EmbeddingProvider, 'id' | 'model'> | null, now = new Date()) {
  return store.sweep(now, embedder ? `${embedder.id}:${embedder.model}` : undefined);
}
