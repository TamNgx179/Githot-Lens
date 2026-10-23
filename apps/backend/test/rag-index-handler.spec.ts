import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose, { type Connection } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { DocumentJobHandlerRegistry } from '../src/features/document-jobs/job-handler.registry.js';
import type { JobExecutionContext } from '../src/features/document-jobs/job-handler.contracts.js';
import { sha256 } from '../src/features/rag/rag-index.js';
import { createRagIndexHandler, parseRagIndexInput } from '../src/features/rag/rag-index.handler.js';
import { MemoryRagIndexStore, MongoRagIndexStore, type RagIndexStore } from '../src/features/rag/rag-index.store.js';
import { RagRetriever } from '../src/features/rag/rag-retriever.js';
import { RAG_LIMITS } from '../src/features/rag/rag.types.js';

const chunk = (id: string, page: number, text: string) => ({ chunkId: id, page, text, checksum: sha256(text) });
const payload = (version = 1, text = 'Lịch thi cuối kỳ môn Mobile tại phòng B2-301') => ({
  documentId: 'doc-1', version, consentId: 'consent-1',
  chunks: [chunk(`v${version}:p1:c1`, 1, text), chunk(`v${version}:p2:c1`, 2, 'Nộp báo cáo đồ án trước 23 giờ ngày 25')],
});

function context(overrides: Partial<JobExecutionContext> = {}): JobExecutionContext & { checkpoints: unknown[] } {
  const checkpoints: unknown[] = [];
  return {
    version: 1, ownerId: 'owner-a', jobId: 'job-1', generation: 1, lease: 'lease-1', deadline: Date.now() + 60_000,
    inputFingerprint: 'a'.repeat(64), signal: new AbortController().signal,
    assertCurrent: async () => undefined, checkpoint: async (value: unknown) => { checkpoints.push(value); },
    ...overrides, checkpoints,
  } as JobExecutionContext & { checkpoints: unknown[] };
}

function counting() {
  const embedder = new FakeAiAdapter();
  const embed = jest.spyOn(embedder, 'embed');
  return { embedder, embed };
}

describe('rag.index handler (memory store)', () => {
  it('registers in the shared registry and indexes under the context owner, not the payload', async () => {
    const store = new MemoryRagIndexStore();
    const registry = new DocumentJobHandlerRegistry();
    registry.register(createRagIndexHandler(new FakeAiAdapter(), store));
    expect(registry.kinds()).toEqual(['rag.index']);
    const result = await registry.execute('rag.index', { text: JSON.stringify(payload()), fileId: 'f1' }, context());
    expect(result).toMatchObject({ kind: 'rag-index', documentId: 'doc-1', version: 1, chunkCount: 2, embeddingModel: 'fake:fake-1', reused: false });
    expect(await store.find('owner-a', 'doc-1', 1)).toBeDefined();
    await expect(registry.execute('rag.index', { ...payload(), ownerId: 'owner-b' }, context())).rejects.toMatchObject({ code: 'JOB_HANDLER_INVALID' });
  });

  it('is idempotent: same content/model reuses the index without new embedding calls', async () => {
    const store = new MemoryRagIndexStore();
    const { embedder, embed } = counting();
    const handler = createRagIndexHandler(embedder, store);
    await handler.run(parseRagIndexInput(payload()), context());
    const again = await handler.run(parseRagIndexInput(payload()), context({ jobId: 'job-2' }));
    expect(again.reused).toBe(true);
    expect(embed).toHaveBeenCalledTimes(1);
    // The adopting job now owns it: the first job's cleanup must not delete the shared index.
    await handler.cleanup(context());
    expect(await store.find('owner-a', 'doc-1', 1)).toBeDefined();
    await handler.cleanup(context({ jobId: 'job-2' }));
    expect(await store.find('owner-a', 'doc-1', 1)).toBeUndefined();
  });

  it('rejects changed text under the same version and replaces older versions on a new one', async () => {
    const store = new MemoryRagIndexStore();
    const handler = createRagIndexHandler(new FakeAiAdapter(), store);
    await handler.run(parseRagIndexInput(payload(1)), context());
    await expect(handler.run(parseRagIndexInput(payload(1, 'đã sửa nội dung')), context({ jobId: 'job-2' }))).rejects.toMatchObject({ code: 'INVALID_CHUNKS' });
    await handler.run(parseRagIndexInput(payload(2)), context({ jobId: 'job-3' }));
    expect(await store.find('owner-a', 'doc-1', 1)).toBeUndefined();
    expect(await store.find('owner-a', 'doc-1', 2)).toBeDefined();
  });

  it('checks the lease before writing and never writes after a cancelled/stale context', async () => {
    const store = new MemoryRagIndexStore();
    let current = true;
    const handler = createRagIndexHandler(new FakeAiAdapter(), store);
    const ctx = context({ assertCurrent: async () => { if (!current) throw new Error('JOB_LEASE_LOST'); } });
    const pending = handler.run(parseRagIndexInput(payload()), { ...ctx, checkpoint: async () => { current = false; } });
    await expect(pending).rejects.toThrow('JOB_LEASE_LOST');
    expect(store.items.size).toBe(0);
  });

  it('rejects over-limit, bad checksum and malformed payloads before any embedding call', async () => {
    const { embedder, embed } = counting();
    const handler = createRagIndexHandler(embedder, new MemoryRagIndexStore());
    expect(() => parseRagIndexInput({ text: 'not json' })).toThrow();
    expect(() => parseRagIndexInput({ documentId: 'doc-1' })).toThrow();
    const tooMany = { ...payload(), chunks: Array.from({ length: RAG_LIMITS.maxChunks + 1 }, (_, i) => chunk(`c${i}`, 1, 'x')) };
    await expect(handler.run(parseRagIndexInput(tooMany), context())).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    const bad = { ...payload(), chunks: [{ ...chunk('c1', 1, 'a'), checksum: 'b'.repeat(64) }] };
    await expect(handler.run(parseRagIndexInput(bad), context())).rejects.toMatchObject({ code: 'INVALID_CHUNKS' });
    await expect(handler.run(parseRagIndexInput({ ...payload(), documentId: 'doc:1' }), context())).rejects.toMatchObject({ code: 'INVALID_CHUNKS' });
    expect(embed).not.toHaveBeenCalled();
  });

  it('retriever returns allowlisted sources for the owner/version and nothing for others', async () => {
    const store = new MemoryRagIndexStore();
    const embedder = new FakeAiAdapter();
    await createRagIndexHandler(embedder, store).run(parseRagIndexInput(payload()), context());
    const retriever = new RagRetriever(store, embedder);
    const signal = new AbortController().signal;
    const ok = await retriever.retrieve({ ownerId: 'owner-a', documentId: 'doc-1', version: 1, question: 'phòng thi môn Mobile' }, signal);
    expect(ok.status).toBe('ok');
    expect(ok.citationAllowlist).toContain('v1:p1:c1');
    expect(await retriever.status('owner-b', 'doc-1', 1)).toEqual({ status: 'missing' });
    await expect(retriever.retrieve({ ownerId: 'owner-b', documentId: 'doc-1', version: 1, question: 'phòng thi' }, signal)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('MongoRagIndexStore (real Mongo)', () => {
  let mongo: MongoMemoryReplSet, client: Connection, store: MongoRagIndexStore;
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    client = await mongoose.createConnection(mongo.getUri(`lens_rag_${randomBytes(4).toString('hex')}`)).asPromise();
    store = new MongoRagIndexStore(client.db!);
    await store.ensureIndexes();
  });
  afterAll(async () => { await client?.close(); await mongo?.stop(); });

  const run = (s: RagIndexStore, ctx = context()) => createRagIndexHandler(new FakeAiAdapter(), s).run(parseRagIndexInput(payload()), ctx);

  it('persists with a TTL index, fences a stale generation and cleans up by job/document/owner', async () => {
    const indexes = await store.indexes.indexes();
    expect(indexes.some((i) => i.key.expiresAt === 1 && i.expireAfterSeconds === 0)).toBe(true);
    await run(store, context({ generation: 2 }));
    // An older generation of the same job can neither adopt nor overwrite the newer result.
    await expect(run(store, context({ generation: 1 }))).rejects.toMatchObject({ code: 'STALE_WRITER' });
    const stored = await store.find('owner-a', 'doc-1', 1);
    expect(stored?.writer).toEqual({ jobId: 'job-1', generation: 2 });
    // Stale write attempt of an older generation once a newer one rewrote the slot.
    await store.save({ ...stored!, writer: { jobId: 'job-1', generation: 3 } });
    await expect(store.save({ ...stored!, writer: { jobId: 'job-1', generation: 2 } })).rejects.toMatchObject({ code: 'STALE_WRITER' });
    expect(await store.deleteByJob('owner-b', { jobId: 'job-1', generation: 9 })).toBe(0);
    expect(await store.deleteByJob('owner-a', { jobId: 'job-1', generation: 3 })).toBe(1);
    await run(store);
    expect(await store.deleteDocument('owner-a', 'doc-1')).toBe(1);
    await run(store);
    expect(await store.deleteOwner('owner-a')).toBe(1);
    expect(await store.find('owner-a', 'doc-1', 1)).toBeUndefined();
  });

  it('does not adopt an expired index', async () => {
    await run(store);
    await store.indexes.updateOne({ ownerId: 'owner-a' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await store.adopt('owner-a', 'doc-1', 1, (await store.find('owner-a', 'doc-1', 1))!.contentHash, { jobId: 'job-9', generation: 1 })).toBe(false);
    await expect(run(store, context({ jobId: 'job-9' }))).resolves.toMatchObject({ reused: false });
    await store.deleteOwner('owner-a');
  });
});
