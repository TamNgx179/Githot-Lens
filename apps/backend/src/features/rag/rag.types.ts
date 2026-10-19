/**
 * RagChunks v1 (producer: Thanh, consumer: Phát). One selected document version per batch.
 * Chunk text is private derived data: same TTL as input (≤24 h), never logged.
 */
export interface RagChunk {
  chunkId: string;
  /** 1-based page for PDF/image sources; text files use 1. */
  page: number;
  text: string;
  /** sha256 hex of `text` (UTF-8), computed by the producer. */
  checksum: string;
}

export interface RagChunkBatch {
  ownerId: string;
  documentId: string;
  version: number;
  consentId: string;
  chunks: RagChunk[];
}

export const RAG_LIMITS = {
  maxChunks: 100,
  maxTotalChars: 50_000,
  maxChunkChars: 4_000,
  maxTopK: 5,
  maxQuestionChars: 2_000,
  ttlMs: 24 * 60 * 60 * 1000,
} as const;

export interface RagIndex {
  ownerId: string;
  documentId: string;
  version: number;
  consentId: string;
  embeddingModel: string;
  dimensions: number;
  createdAt: Date;
  expiresAt: Date;
  entries: { chunkId: string; page: number; text: string; vector: number[] }[];
}

export interface RagContext {
  chunkId: string;
  page: number;
  text: string;
  score: number;
}

export type RagRetrieval =
  | { status: 'ok'; contexts: RagContext[]; citationAllowlist: string[] }
  /** Spec BR-26: answer must say sources are missing; never silently switch to plain chat. */
  | { status: 'insufficient_sources'; contexts: []; citationAllowlist: [] };
