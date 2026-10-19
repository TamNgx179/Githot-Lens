import { describe, it, expect } from '@jest/globals';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { buildRagIndex, checkCitations, retrieve, sha256, validateChunkBatch } from '../src/features/rag/rag-index.js';
import { RAG_LIMITS, type RagChunkBatch } from '../src/features/rag/rag.types.js';

const embedder = new FakeAiAdapter();
const signal = new AbortController().signal;
const chunk = (id: string, page: number, text: string) => ({ chunkId: id, page, text, checksum: sha256(text) });
const batch = (chunks = [
  chunk('c1', 1, 'Lịch thi cuối kỳ môn Mobile vào thứ Hai ngày 19 tháng 10 tại phòng B2-301'),
  chunk('c2', 2, 'Nộp báo cáo đồ án qua hệ thống trước 23 giờ ngày 25 tháng 10'),
  chunk('c3', 3, 'Nhóm gồm Tâm Thanh Phát Nam phụ trách các phần khác nhau'),
]): RagChunkBatch => ({ ownerId: 'u1', documentId: 'd1', version: 2, consentId: 'consent-1', chunks });
const query = { ownerId: 'u1', documentId: 'd1', version: 2 };

describe('RAG chunk contract v1', () => {
  it('rejects bad checksum, duplicates, empty consent and over-limit batches without truncating', () => {
    expect(() => validateChunkBatch(batch())).not.toThrow();
    expect(() => validateChunkBatch(batch([{ ...chunk('c1', 1, 'a'), checksum: 'bad' }]))).toThrow('Checksum');
    expect(() => validateChunkBatch(batch([chunk('c1', 1, 'a'), chunk('c1', 2, 'b')]))).toThrow('Duplicate');
    expect(() => validateChunkBatch({ ...batch(), consentId: '' })).toThrow('consent');
    const many = Array.from({ length: RAG_LIMITS.maxChunks + 1 }, (_, i) => chunk(`c${i}`, 1, 'x'));
    expect(() => validateChunkBatch(batch(many))).toThrow('Too many');
    const long = Array.from({ length: 13 }, (_, i) => chunk(`c${i}`, 1, 'y'.repeat(4000)));
    expect(() => validateChunkBatch(batch(long))).toThrow('too long');
  });
});

describe('RAG retrieval POC', () => {
  it('returns top-k ≤5 sources from the same owner/version with a citation allowlist', async () => {
    const index = await buildRagIndex(batch(), embedder, signal, new Date('2026-10-12T00:00:00Z'));
    expect(index.embeddingModel).toBe('fake:fake-1');
    const result = await retrieve(index, { ...query, question: 'phòng thi môn Mobile ở đâu', topK: 50 }, embedder, signal, new Date('2026-10-12T01:00:00Z'));
    expect(result.status).toBe('ok');
    expect(result.contexts.length).toBeLessThanOrEqual(5);
    expect(result.contexts[0]).toMatchObject({ chunkId: 'c1', page: 1 });
    expect(checkCitations(['c1', 'c9'], result.citationAllowlist)).toEqual({ valid: ['c1'], invalid: ['c9'] });
  });
  it('reports insufficient sources instead of guessing', async () => {
    const index = await buildRagIndex(batch(), embedder, signal);
    expect(await retrieve(index, { ...query, question: 'công thức nấu phở bò' }, embedder, signal)).toEqual({ status: 'insufficient_sources', contexts: [], citationAllowlist: [] });
  });
  it('blocks cross-owner, stale version, expired index and changed embedding model', async () => {
    const created = new Date('2026-10-12T00:00:00Z');
    const index = await buildRagIndex(batch(), embedder, signal, created);
    const q = { ...query, question: 'lịch thi' };
    await expect(retrieve(index, { ...q, ownerId: 'u2' }, embedder, signal, created)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(retrieve(index, { ...q, version: 1 }, embedder, signal, created)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(retrieve(index, q, embedder, signal, new Date(created.getTime() + RAG_LIMITS.ttlMs))).rejects.toMatchObject({ code: 'EXPIRED' });
    await expect(retrieve({ ...index, embeddingModel: 'gemini:other' }, q, embedder, signal, created)).rejects.toMatchObject({ code: 'MODEL_MISMATCH' });
  });
});
