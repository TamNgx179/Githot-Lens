import type { RagChunk, RagChunkBatch } from '../../../../../backend/src/features/rag/rag.types';
import { DocumentError, type SelectedContent } from '../types/document.types';
import { validatePages } from './text-ingestion';

// RagChunks v1 producer only. Embedding/index/retrieval implementation remains Phát's.
export interface ChunkingOptions {
  ownerId: string;
  consentId: string;
  maxChunkChars?: number;
  sha256(text: string): Promise<string>;
  signal?: AbortSignal;
}

function assertActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DocumentError('CANCELLED');
}

/** Keep original page numbers and exact text; no overlap inflating the 50k contract. */
export async function createRagChunks(content: SelectedContent, options: ChunkingOptions): Promise<RagChunkBatch> {
  assertActive(options.signal);
  if (!options.ownerId || !options.consentId || !content.documentId ||
    !Number.isSafeInteger(content.version) || content.version < 1) throw new DocumentError('INVALID_RAG_IDENTITY');
  validatePages(content.pages);
  const max = options.maxChunkChars ?? 2000;
  if (!Number.isInteger(max) || max < 2 || max > 4000) throw new DocumentError('INVALID_CHUNK_SIZE');
  const chunks: RagChunk[] = [];
  for (const page of [...content.pages].sort((left, right) => left.page - right.page)) {
    let start = 0;
    let part = 0;
    while (start < page.text.length) {
      assertActive(options.signal);
      let end = Math.min(start + max, page.text.length);
      // Avoid splitting a UTF-16 surrogate pair; hashes use the exact UTF-8 text.
      const preceding = page.text.charCodeAt(end - 1);
      const following = page.text.charCodeAt(end);
      if (end < page.text.length && preceding >= 0xd800 && preceding <= 0xdbff && following >= 0xdc00 && following <= 0xdfff) end -= 1;
      if (end < page.text.length) {
        const window = page.text.slice(start, end);
        const boundary = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
        if (boundary >= Math.floor(max / 2)) end = start + boundary + 1;
      }
      const text = page.text.slice(start, end);
      start = end;
      if (!text.trim()) continue;
      part += 1;
      if (chunks.length >= 100) throw new DocumentError('TOO_MANY_CHUNKS');
      const checksum = await options.sha256(text);
      assertActive(options.signal);
      if (!/^[a-f0-9]{64}$/.test(checksum)) throw new DocumentError('INVALID_CHECKSUM');
      chunks.push({ chunkId: `v${content.version}:p${page.page}:c${part}`, page: page.page, text, checksum });
    }
  }
  if (!chunks.length) throw new DocumentError('EMPTY_TEXT');
  return {
    ownerId: options.ownerId, documentId: content.documentId,
    version: content.version, consentId: options.consentId, chunks,
  };
}

export interface CitationSelection {
  documentId: string;
  version: number;
  chunkId: string;
  page: number;
  text: string;
}

/** A citation must be both retrieved and present in the currently selected version. */
export function resolveCitation(batch: RagChunkBatch, allowlist: readonly string[], chunkId: string, version: number): CitationSelection {
  if (version !== batch.version || !allowlist.includes(chunkId)) throw new DocumentError('INVALID_CITATION');
  const chunk = batch.chunks.find((candidate) => candidate.chunkId === chunkId);
  if (!chunk) throw new DocumentError('INVALID_CITATION');
  return { documentId: batch.documentId, version, chunkId, page: chunk.page, text: chunk.text };
}
