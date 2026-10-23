import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '../ai/ai.types.js';
import { JobHandlerError, type DocumentJobHandler, type JobCleanupContext } from '../document-jobs/index.js';
import { buildRagIndex, RagError, validateChunkBatch } from './rag-index.js';
import type { RagIndexStore } from './rag-index.store.js';
import type { RagChunk, RagChunkBatch } from './rag.types.js';

/** Owner comes from the job context; a payload may echo it but never chooses it. */
export type RagIndexInput = Omit<RagChunkBatch, 'ownerId'> & { ownerId?: string };

export interface RagIndexResult {
  kind: 'rag-index';
  documentId: string;
  version: number;
  chunkCount: number;
  embeddingModel: string;
  dimensions: number;
  expiresAt: string;
  /** True when an identical, unexpired index was adopted without calling the embedder again. */
  reused: boolean;
}

const MAX_PAYLOAD_CHARS = 2 * 1024 * 1024;

/**
 * `rag.index` handler for the shared worker (Phát → Tâm contract). Accepts a RagChunks v1 object or
 * the cloud runtime's `{ text }` wrapper carrying that JSON. Idempotent per owner/document/version/
 * content/model; checks `assertCurrent()` before every side effect and fences writes by generation.
 */
export function createRagIndexHandler(embedder: EmbeddingProvider, store: RagIndexStore, now: () => Date = () => new Date()):
  DocumentJobHandler<RagIndexInput, RagIndexResult> {
  return {
    kind: 'rag.index',
    version: 1,
    parse: parseRagIndexInput,
    async run(input, context) {
      if (input.ownerId !== undefined && input.ownerId !== context.ownerId) throw new JobHandlerError('JOB_HANDLER_INVALID');
      const batch: RagChunkBatch = { ...input, ownerId: context.ownerId };
      validateChunkBatch(batch);
      const contentHash = ragContentHash(batch.chunks);
      const writer = { jobId: context.jobId, generation: context.generation };
      const model = `${embedder.id}:${embedder.model}`;
      const existing = await store.find(batch.ownerId, batch.documentId, batch.version);
      if (existing && existing.contentHash === contentHash && existing.embeddingModel === model && existing.expiresAt > now()) {
        await context.assertCurrent();
        if (await store.adopt(batch.ownerId, batch.documentId, batch.version, contentHash, writer)) return summary(existing, true);
      }
      // A version is immutable: different text under the same version is a producer bug, not an update.
      if (existing && existing.contentHash !== contentHash && existing.expiresAt > now()) {
        throw new RagError('INVALID_CHUNKS', 'Version already indexed with different content.');
      }
      await context.checkpoint({ version: 1, phase: 'embedding', chunkCount: batch.chunks.length });
      const index = await buildRagIndex(batch, embedder, context.signal, now());
      await context.assertCurrent();
      await store.save({ ...index, contentHash, writer });
      return summary(index, false);
    },
    parseResult: parseRagIndexResult,
    async cleanup(context: JobCleanupContext) {
      await context.assertCurrent();
      await store.deleteByJob(context.ownerId, { jobId: context.jobId, generation: context.generation });
    },
  };
}

export function parseRagIndexInput(raw: unknown): RagIndexInput {
  let value = raw;
  if (isRecord(value) && typeof value.text === 'string' && !('chunks' in value)) {
    if (value.text.length > MAX_PAYLOAD_CHARS) throw new JobHandlerError('JOB_HANDLER_INVALID');
    try { value = JSON.parse(value.text); } catch { throw new JobHandlerError('JOB_HANDLER_INVALID'); }
  }
  if (!isRecord(value) || !Array.isArray(value.chunks)) throw new JobHandlerError('JOB_HANDLER_INVALID');
  const { documentId, version, consentId, ownerId, chunks } = value;
  if (typeof documentId !== 'string' || typeof consentId !== 'string' || typeof version !== 'number' ||
    (ownerId !== undefined && typeof ownerId !== 'string')) throw new JobHandlerError('JOB_HANDLER_INVALID');
  const parsed: RagChunk[] = chunks.map((chunk) => {
    if (!isRecord(chunk) || typeof chunk.chunkId !== 'string' || typeof chunk.page !== 'number' ||
      typeof chunk.text !== 'string' || typeof chunk.checksum !== 'string') throw new JobHandlerError('JOB_HANDLER_INVALID');
    return { chunkId: chunk.chunkId, page: chunk.page, text: chunk.text, checksum: chunk.checksum };
  });
  return { documentId, version, consentId, ...(ownerId === undefined ? {} : { ownerId }), chunks: parsed };
}

export function parseRagIndexResult(value: unknown): RagIndexResult {
  if (!isRecord(value) || value.kind !== 'rag-index' || typeof value.documentId !== 'string' || !Number.isSafeInteger(value.version) ||
    !Number.isSafeInteger(value.chunkCount) || (value.chunkCount as number) < 1 || typeof value.embeddingModel !== 'string' ||
    !Number.isSafeInteger(value.dimensions) || typeof value.expiresAt !== 'string' || Number.isNaN(Date.parse(value.expiresAt)) ||
    typeof value.reused !== 'boolean') throw new JobHandlerError('JOB_HANDLER_INVALID');
  return Object.freeze({
    kind: 'rag-index', documentId: value.documentId, version: value.version as number, chunkCount: value.chunkCount as number,
    embeddingModel: value.embeddingModel, dimensions: value.dimensions as number, expiresAt: value.expiresAt, reused: value.reused,
  });
}

export function ragContentHash(chunks: readonly RagChunk[]): string {
  const hash = createHash('sha256');
  for (const c of chunks) hash.update(`${c.chunkId}\u0000${c.page}\u0000${c.checksum}\u0000`);
  return hash.digest('hex');
}

function summary(index: { documentId: string; version: number; entries: unknown[]; embeddingModel: string; dimensions: number; expiresAt: Date }, reused: boolean): RagIndexResult {
  return {
    kind: 'rag-index', documentId: index.documentId, version: index.version, chunkCount: index.entries.length,
    embeddingModel: index.embeddingModel, dimensions: index.dimensions, expiresAt: index.expiresAt.toISOString(), reused,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
