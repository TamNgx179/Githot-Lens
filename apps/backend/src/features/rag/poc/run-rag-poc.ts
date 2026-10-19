/**
 * RAG POC (tuần 2): đo build index + truy xuất trên tài liệu tổng hợp ở giới hạn MVP
 * (100 đoạn, 50.000 ký tự, top-k 5). Chạy sau `npm run api:build`:
 *   node --expose-gc apps/backend/dist/src/features/rag/poc/run-rag-poc.js            # embedder tổng hợp, không mạng
 *   node --expose-gc --env-file=apps/backend/.env apps/backend/dist/src/features/rag/poc/run-rag-poc.js --gemini
 * Chỉ gửi văn bản tổng hợp; không in credential hay nội dung đoạn.
 */
import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '../../ai/ai.types.js';
import { readAiConfig } from '../../ai/ai.config.js';
import { createEmbeddingProvider } from '../../ai/ai.module.js';
import { buildRagIndex, retrieve, sha256 } from '../rag-index.js';
import { RAG_LIMITS, type RagChunkBatch } from '../rag.types.js';

const TOPICS = ['lịch họp', 'đồ án', 'thông báo', 'tài liệu', 'máy chủ', 'kiểm thử', 'phát hành', 'quyền riêng tư', 'pin', 'bộ nhớ'];

/** Random-but-stable vectors with a real model's dimension: measures cosine/RAM cost, not quality. */
class SyntheticEmbedder implements EmbeddingProvider {
  readonly id = 'fake' as const;
  constructor(readonly dimensions: number, readonly model = `synthetic-${dimensions}`) {}
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      let seed = createHash('sha256').update(text).digest().readUInt32BE(0);
      return Array.from({ length: this.dimensions }, () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32 - 0.5;
      });
    });
  }
}

function syntheticBatch(): RagChunkBatch {
  const perChunk = Math.floor(RAG_LIMITS.maxTotalChars / RAG_LIMITS.maxChunks);
  const chunks = Array.from({ length: RAG_LIMITS.maxChunks }, (_, i) => {
    const topic = TOPICS[i % TOPICS.length];
    let text = `Đoạn ${i + 1} nói về ${topic}. `;
    while (text.length < perChunk) text += `Nhóm ghi chú ${topic} số ${i + 1} cho báo cáo tổng hợp. `;
    text = text.slice(0, perChunk);
    return { chunkId: `c${i + 1}`, page: Math.floor(i / 10) + 1, text, checksum: sha256(text) };
  });
  return { ownerId: 'poc-owner', documentId: 'poc-doc', version: 1, consentId: 'poc-consent', chunks };
}

const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];

async function measure(embedder: EmbeddingProvider, label: string) {
  const batch = syntheticBatch();
  globalThis.gc?.();
  const before = process.memoryUsage();
  const started = performance.now();
  const index = await buildRagIndex(batch, embedder, AbortSignal.timeout(120_000));
  const buildMs = performance.now() - started;
  globalThis.gc?.();
  const after = process.memoryUsage();
  // Size if stored as one MongoDB document (limit 16 MiB); JSON is an upper bound of BSON doubles.
  const docBytes = Buffer.byteLength(JSON.stringify(index));
  const timings: number[] = [];
  let ok = 0;
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const result = await retrieve(index, { ownerId: 'poc-owner', documentId: 'poc-doc', version: 1, question: `Ghi chú về ${TOPICS[i % TOPICS.length]}?`, minScore: -1 }, embedder, AbortSignal.timeout(60_000));
    timings.push(performance.now() - t);
    if (result.status === 'ok' && result.contexts.length === RAG_LIMITS.maxTopK) ok++;
  }
  console.log(`${label}: chunks=${index.entries.length} dims=${index.dimensions} build=${buildMs.toFixed(0)}ms ` +
    `retrieve p50=${percentile(timings, 0.5).toFixed(1)}ms p95=${percentile(timings, 0.95).toFixed(1)}ms top5=${ok}/20 ` +
    `heapΔ=${mb(after.heapUsed - before.heapUsed)}MB rss=${mb(after.rss)}MB indexDoc≈${mb(docBytes)}MB`);
}

async function main() {
  if (process.argv.includes('--gemini')) {
    const config = readAiConfig({ ...process.env, AI_PROVIDER: 'gemini' });
    const embedder = createEmbeddingProvider(config);
    if (!embedder) throw new Error('Cần GEMINI_API_KEY và GEMINI_EMBEDDING_MODEL.');
    await measure(embedder, `gemini:${embedder.model}`);
    return;
  }
  for (const dims of [768, 1536, 3072]) await measure(new SyntheticEmbedder(dims), `synthetic-${dims}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'RAG POC failed');
  process.exitCode = 1;
});
