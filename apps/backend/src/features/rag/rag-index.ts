import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '../ai/ai.types.js';
import { RAG_LIMITS, type RagChunkBatch, type RagIndex, type RagRetrieval } from './rag.types.js';

export class RagError extends Error {
  constructor(readonly code: 'INVALID_CHUNKS' | 'LIMIT_EXCEEDED' | 'NOT_FOUND' | 'EXPIRED' | 'MODEL_MISMATCH' | 'INVALID_QUERY' | 'STALE_WRITER', message: string) {
    super(message);
    this.name = 'RagError';
  }
}

const RAG_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Validates a RagChunks v1 batch before any provider call; rejects instead of truncating (E-11). */
export function validateChunkBatch(batch: RagChunkBatch): void {
  if (!batch.ownerId || !batch.documentId || !batch.consentId || !Number.isInteger(batch.version) || batch.version < 1) {
    throw new RagError('INVALID_CHUNKS', 'Missing owner/document/version/consent.');
  }
  // Ids become storage keys; a separator inside one could alias another owner's/document's slot.
  if (![batch.ownerId, batch.documentId].every((id) => RAG_ID.test(id))) throw new RagError('INVALID_CHUNKS', 'Invalid owner/document id.');
  if (batch.chunks.length === 0) throw new RagError('INVALID_CHUNKS', 'No chunks.');
  if (batch.chunks.length > RAG_LIMITS.maxChunks) throw new RagError('LIMIT_EXCEEDED', 'Too many chunks.');
  let total = 0;
  const ids = new Set<string>();
  for (const chunk of batch.chunks) {
    if (!chunk.chunkId || ids.has(chunk.chunkId)) throw new RagError('INVALID_CHUNKS', 'Duplicate or empty chunkId.');
    ids.add(chunk.chunkId);
    if (!Number.isInteger(chunk.page) || chunk.page < 1) throw new RagError('INVALID_CHUNKS', 'Invalid page.');
    if (!chunk.text.trim()) throw new RagError('INVALID_CHUNKS', 'Empty chunk.');
    if (chunk.text.length > RAG_LIMITS.maxChunkChars) throw new RagError('LIMIT_EXCEEDED', 'Chunk too long.');
    if (sha256(chunk.text) !== chunk.checksum) throw new RagError('INVALID_CHUNKS', 'Checksum mismatch.');
    total += chunk.text.length;
  }
  if (total > RAG_LIMITS.maxTotalChars) throw new RagError('LIMIT_EXCEEDED', 'Document text too long.');
}

export async function buildRagIndex(
  batch: RagChunkBatch,
  embedder: EmbeddingProvider,
  signal: AbortSignal,
  now = new Date(),
): Promise<RagIndex> {
  validateChunkBatch(batch);
  const vectors = await embedder.embed(batch.chunks.map((c) => c.text), 'document', signal);
  const dimensions = vectors[0]?.length ?? 0;
  if (vectors.length !== batch.chunks.length || !dimensions || vectors.some((v) => v.length !== dimensions)) {
    throw new RagError('MODEL_MISMATCH', 'Embedding count/dimension mismatch.');
  }
  return {
    ownerId: batch.ownerId,
    documentId: batch.documentId,
    version: batch.version,
    consentId: batch.consentId,
    embeddingModel: `${embedder.id}:${embedder.model}`,
    dimensions,
    createdAt: now,
    expiresAt: new Date(now.getTime() + RAG_LIMITS.ttlMs),
    entries: batch.chunks.map((c, i) => ({ chunkId: c.chunkId, page: c.page, text: c.text, vector: vectors[i] })),
  };
}

export interface RagQuery {
  ownerId: string;
  documentId: string;
  version: number;
  question: string;
  topK?: number;
  /** Cosine threshold below which a chunk is not treated as a source. Tune with the AC-16 dataset. */
  minScore?: number;
}

/**
 * Retrieves top-k chunks of exactly one owner/document/version. Cross-owner, stale version,
 * expired index or a different embedding model look the same as "not found" to the caller.
 */
export async function retrieve(
  index: RagIndex | undefined,
  query: RagQuery,
  embedder: EmbeddingProvider,
  signal: AbortSignal,
  now = new Date(),
): Promise<RagRetrieval> {
  if (!index || index.ownerId !== query.ownerId || index.documentId !== query.documentId || index.version !== query.version) {
    throw new RagError('NOT_FOUND', 'Index not found.');
  }
  // Expiry blocks reads even if cleanup has not run yet (spec §2 TTL).
  if (index.expiresAt.getTime() <= now.getTime()) throw new RagError('EXPIRED', 'Index expired.');
  if (index.embeddingModel !== `${embedder.id}:${embedder.model}`) throw new RagError('MODEL_MISMATCH', 'Embedding model changed; rebuild index.');
  const question = query.question.trim();
  if (!question || question.length > RAG_LIMITS.maxQuestionChars) throw new RagError('INVALID_QUERY', 'Invalid question length.');
  const topK = Math.min(Math.max(1, query.topK ?? RAG_LIMITS.maxTopK), RAG_LIMITS.maxTopK);
  const [vector] = await embedder.embed([question], 'query', signal);
  if (!vector || vector.length !== index.dimensions) throw new RagError('MODEL_MISMATCH', 'Query embedding dimension mismatch.');
  const minScore = query.minScore ?? 0.3;
  const contexts = index.entries
    .map((e) => ({ chunkId: e.chunkId, page: e.page, text: e.text, score: cosine(vector, e.vector) }))
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
  if (!contexts.length) return { status: 'insufficient_sources', contexts: [], citationAllowlist: [] };
  return { status: 'ok', contexts, citationAllowlist: contexts.map((c) => c.chunkId) };
}

/** BR-26/E-34: a citation is valid only if it belongs to the chunks retrieved for this answer. */
export function checkCitations(cited: string[], allowlist: readonly string[]): { valid: string[]; invalid: string[] } {
  const allowed = new Set(allowlist);
  const unique = [...new Set(cited)];
  return { valid: unique.filter((id) => allowed.has(id)), invalid: unique.filter((id) => !allowed.has(id)) };
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
