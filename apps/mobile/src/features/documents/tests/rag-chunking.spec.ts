import { createHash } from 'node:crypto';
import { createRagChunks, resolveCitation } from '../services/rag-chunking';
import type { SelectedContent } from '../types/document.types';

const sha256 = async (text: string) => createHash('sha256').update(text).digest('hex');
const content: SelectedContent = {
  documentId: 'document-1', version: 2,
  pages: [{ page: 3, text: 'Tiếng Việt 😀 source text.', method: 'ocr' }], text: 'Tiếng Việt 😀 source text.',
};
const options = { ownerId: 'owner-a', consentId: 'consent-1', sha256 };

describe('RagChunks v1 producer', () => {
  it('preserves page, exact source and SHA-256 without embedding anything', async () => {
    const batch = await createRagChunks(content, options);
    expect(batch.ownerId).toBe('owner-a');
    expect(batch.documentId).toBe('document-1');
    expect(batch.version).toBe(2);
    expect(batch.chunks[0]).toEqual({ chunkId: 'v2:p3:c1', page: 3, text: content.text, checksum: await sha256(content.text) });
  });

  it('produces deterministic IDs and checksum across identical executions', async () => {
    expect(await createRagChunks(content, options)).toEqual(await createRagChunks(content, options));
  });

  it('splits long pages without overlap or truncation', async () => {
    const text = 'word '.repeat(800);
    const source = { ...content, pages: [{ page: 3, text, method: 'text' as const }] };
    const batch = await createRagChunks(source, { ...options, maxChunkChars: 1000 });
    expect(batch.chunks.map((chunk) => chunk.text).join('')).toBe(text);
    expect(batch.chunks.every((chunk) => chunk.text.length <= 1000)).toBe(true);
    expect(new Set(batch.chunks.map((chunk) => chunk.chunkId)).size).toBe(batch.chunks.length);
  });

  it('never splits an emoji surrogate pair between chunks', async () => {
    const text = '😀'.repeat(20);
    const batch = await createRagChunks({ ...content, pages: [{ page: 1, text, method: 'text' }] }, { ...options, maxChunkChars: 3 });
    expect(batch.chunks.every((chunk) => chunk.text === '😀')).toBe(true);
    expect(batch.chunks.map((chunk) => chunk.text).join('')).toBe(text);
  });

  it('rejects more than 100 chunks rather than silently dropping source text', async () => {
    await expect(createRagChunks({ ...content, pages: [{ page: 1, text: 'x'.repeat(202), method: 'text' }] }, { ...options, maxChunkChars: 2 })).rejects.toThrow('TOO_MANY_CHUNKS');
  });

  it.each([0, 1, 4001, 1.5, NaN])('rejects invalid chunk size %s', async (maxChunkChars) => {
    await expect(createRagChunks(content, { ...options, maxChunkChars })).rejects.toThrow('INVALID_CHUNK_SIZE');
  });

  it('rejects missing consent, oversized pages and duplicate page provenance', async () => {
    await expect(createRagChunks(content, { ...options, consentId: '' })).rejects.toThrow('INVALID_RAG_IDENTITY');
    await expect(createRagChunks({ ...content, pages: [content.pages[0], content.pages[0]] }, options)).rejects.toThrow('INVALID_PAGES');
    await expect(createRagChunks({ ...content, pages: [{ page: 1, text: 'x'.repeat(50_001), method: 'text' }] }, options)).rejects.toThrow('TEXT_LIMIT_EXCEEDED');
  });

  it('rejects an invalid hash implementation and an abort during hashing', async () => {
    await expect(createRagChunks(content, { ...options, sha256: async () => 'fake' })).rejects.toThrow('INVALID_CHECKSUM');
    const controller = new AbortController();
    await expect(createRagChunks(content, { ...options, signal: controller.signal, sha256: async (text) => { controller.abort(); return sha256(text); } })).rejects.toThrow('CANCELLED');
  });

  it('opens only retrieved citations from the selected document version', async () => {
    const batch = await createRagChunks(content, options);
    const id = batch.chunks[0].chunkId;
    expect(resolveCitation(batch, [id], id, 2)).toMatchObject({ documentId: content.documentId, page: 3, text: content.text });
    expect(() => resolveCitation(batch, [], id, 2)).toThrow('INVALID_CITATION');
    expect(() => resolveCitation(batch, [id], id, 1)).toThrow('INVALID_CITATION');
    expect(() => resolveCitation(batch, ['forged'], 'forged', 2)).toThrow('INVALID_CITATION');
  });
});
