import { createHash } from 'node:crypto';
import type { RagChunkBatch } from '../../../../../backend/src/features/rag/rag.types';
import { RagIndexService, type RagIndexClient, type RagIndexConsent } from '../services/rag-index-service';
import { DocumentImportController, type PickedFile } from '../services/document-import-controller';
import { DocumentProcessor, type NativeDocumentSource } from '../services/document-processor';
import { DocumentSqliteStore } from '../storage/document-sqlite-store';
import type { DeviceState } from '../services/device-policy';
import type { LocalDocument } from '../types/document.types';
import { database, deferred, documentFixture, healthyDevice, nativeSource, processorFixture } from './fixtures';

const sha256 = async (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

describe('review regressions: RAG cleanup during a re-index', () => {
  let fixture: ReturnType<typeof documentFixture>;
  afterEach(() => fixture.close());

  function client(overrides: Partial<RagIndexClient> = {}) {
    const removed: string[] = [];
    const value: RagIndexClient = {
      submit: async (_batch: RagChunkBatch) => ({ status: 'ready', expiresAt: Date.now() + 3_600_000 }),
      status: async () => ({ status: 'ready' }),
      remove: async ({ documentId }) => { removed.push(documentId); },
      ...overrides,
    };
    return { value, removed };
  }

  async function setup(indexClient = client(), documents = fixture.service) {
    const now = Date.now();
    const service = new RagIndexService({ documents, session: fixture.identity, client: indexClient.value, sha256, now: () => now });
    const document = await fixture.service.importText('Notes.txt', 'Synthetic page text for the index.');
    const consent = (version: number): RagIndexConsent => ({
      id: `consent-${version}`, ownerId: fixture.identity.ownerId, documentId: document.id, version, pages: [1], expiresAt: now + 60_000,
    });
    return { service, document, consent, indexClient };
  }

  it('removes the old server index when the document is deleted while a re-index is still preparing', async () => {
    fixture = documentFixture();
    const indexClient = client();
    const gate = deferred<void>();
    // Hold select() for the second index() so forget() lands while the state is `preparing`.
    let calls = 0;
    const documents = new Proxy(fixture.service, {
      get(target, key, receiver) {
        if (key === 'select') {
          return async (...args: Parameters<typeof target.select>) => {
            calls += 1;
            if (calls === 2) await gate.promise;
            return target.select(...args);
          };
        }
        const value = Reflect.get(target, key, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const { service, document, consent } = await setup(indexClient, documents);
    await service.index(consent(document.version));
    expect((await service.state(document.id)).phase).toBe('ready');
    const reindex = service.index(consent(document.version)).catch((error: Error) => error);
    await Promise.resolve();
    expect((await service.state(document.id)).phase).toBe('preparing');
    await expect(service.forget(document.id)).resolves.toBe('removed');
    expect(indexClient.removed).toEqual([document.id]);
    gate.resolve();
    expect(await reindex).toBeInstanceOf(Error);
  });

  it('reports nothing_to_remove when a first index is deleted before it reached submit', async () => {
    fixture = documentFixture();
    const indexClient = client();
    const gate = deferred<void>();
    const documents = new Proxy(fixture.service, {
      get(target, key, receiver) {
        if (key === 'select') return async (...args: Parameters<typeof target.select>) => { await gate.promise; return target.select(...args); };
        const value = Reflect.get(target, key, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const { service, document, consent } = await setup(indexClient, documents);
    const first = service.index(consent(document.version)).catch((error: Error) => error);
    await Promise.resolve();
    await expect(service.forget(document.id)).resolves.toBe('nothing_to_remove');
    gate.resolve();
    expect(await first).toBeInstanceOf(Error);
    expect(indexClient.removed).toEqual([]);
  });

  it('keeps retrying remote cleanup after a failed removal even once local state is gone', async () => {
    fixture = documentFixture();
    let fail = true;
    const removed: string[] = [];
    const indexClient = client({ remove: async ({ documentId }) => { if (fail) throw new Error('offline'); removed.push(documentId); } });
    const { service, document, consent } = await setup(indexClient);
    await service.index(consent(document.version));
    await expect(service.forget(document.id)).resolves.toBe('cleanup_pending');
    fail = false;
    await expect(service.forget(document.id)).resolves.toBe('removed');
    expect(removed).toEqual([document.id]);
    await expect(service.forget(document.id)).resolves.toBe('nothing_to_remove');
  });

  it('reset() forgets remote markers for the next owner', async () => {
    fixture = documentFixture();
    const indexClient = client();
    const { service, document, consent } = await setup(indexClient);
    await service.index(consent(document.version));
    service.reset();
    await expect(service.forget(document.id)).resolves.toBe('nothing_to_remove');
    expect(indexClient.removed).toEqual([]);
  });
});

describe('review regressions: one corrupt row does not hide the library', () => {
  const base: LocalDocument = {
    id: 'doc-1', ownerId: 'owner-a', name: 'Synthetic', kind: 'text', version: 1, revision: 1,
    status: 'ready', pages: [{ page: 1, text: 'text', method: 'text' }], pageCount: 1, nextPage: 2, createdAt: 1, updatedAt: 1,
  };
  let db: ReturnType<typeof database>;
  let store: DocumentSqliteStore;
  beforeEach(() => { db = database(); store = new DocumentSqliteStore(db.connection); });
  afterEach(() => db.close());

  it.each([
    ['invalid JSON', '{invalid'],
    ['owner mismatch', JSON.stringify({ ...base, id: 'doc-bad', ownerId: 'owner-b' })],
    ['revision mismatch', JSON.stringify({ ...base, id: 'doc-bad', revision: 9 })],
    ['missing pages', JSON.stringify({ ...base, id: 'doc-bad', pages: undefined })],
  ])('list() skips a row with %s and get() still reports it', async (_label, payload) => {
    await store.insert(base);
    await store.insert({ ...base, id: 'doc-bad', updatedAt: 2 });
    await db.connection.runAsync('UPDATE thanh_documents SET payload=? WHERE document_id=?', payload, 'doc-bad');
    expect((await store.list('owner-a')).map((entry) => entry.id)).toEqual(['doc-1']);
    await expect(store.get('owner-a', 'doc-bad')).rejects.toThrow('CORRUPT_DOCUMENT');
    await store.deleteAll('owner-a');
    expect(await store.list('owner-a')).toEqual([]);
  });

  it('cold-start recovery still repairs healthy processing documents beside a corrupt row', async () => {
    const fixture = documentFixture();
    try {
      await fixture.store.insert({ ...base, status: 'processing', pages: [], nextPage: 1, pageCount: 2, kind: 'pdf', sourceChecksum: 'a'.repeat(64) } as LocalDocument);
      await fixture.store.insert({ ...base, id: 'doc-bad' });
      await fixture.connection.runAsync('UPDATE thanh_documents SET payload=? WHERE document_id=?', '{', 'doc-bad');
      expect(await fixture.service.recover()).toBe(1);
      expect((await fixture.service.read('doc-1')).status).not.toBe('processing');
    } finally { fixture.close(); }
  });
});

describe('review regressions: total text limit stops pointless resumes', () => {
  let fixture: ReturnType<typeof processorFixture>;
  afterEach(() => fixture.close());

  function bigSource(pageCount: number, charsPerPage: number): NativeDocumentSource {
    const source = nativeSource(pageCount);
    source.extractPage = jest.fn(async (page: number) => ({ page, text: 'x'.repeat(charsPerPage), method: 'ocr' as const }));
    return source;
  }

  it('fails resume before extracting again when the limit was already hit', async () => {
    fixture = processorFixture();
    await expect(fixture.processor.process('PDF', bigSource(3, 20_000))).rejects.toThrow('TEXT_LIMIT_EXCEEDED');
    const partial = await fixture.service.read('extracted');
    expect(partial).toMatchObject({ status: 'partial', errorCode: 'TEXT_LIMIT_EXCEEDED', nextPage: 3 });
    const retry = bigSource(3, 20_000);
    await expect(fixture.processor.process('PDF', retry, partial.id)).rejects.toThrow('TEXT_LIMIT_EXCEEDED');
    expect(retry.extractPage).not.toHaveBeenCalled();
    expect((await fixture.service.read(partial.id)).pages).toHaveLength(2);
  });

  it('allows resume again after an edit shortens the saved text', async () => {
    fixture = processorFixture();
    await expect(fixture.processor.process('PDF', bigSource(3, 20_000))).rejects.toThrow('TEXT_LIMIT_EXCEEDED');
    const partial = await fixture.service.read('extracted');
    const edited = await fixture.service.editPage(partial.id, partial.version, 1, 'short');
    expect(edited.errorCode).toBeUndefined();
    const retry = bigSource(3, 20_000);
    const resumed = await fixture.processor.process('PDF', retry, partial.id);
    expect(resumed.status).toBe('ready');
    expect(retry.extractPage).toHaveBeenCalledTimes(1);
  });

  it.each(['OCR_FAILED', 'DISK_FULL'])('an edit leaves other error codes (%s) untouched', async (code) => {
    fixture = processorFixture();
    const source = nativeSource(3);
    source.extractPage = jest.fn(async (page: number) => {
      if (page === 2) throw Object.assign(new (await import('../types/document.types')).DocumentError(code));
      return { page, text: 'ok', method: 'text' as const };
    });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow(code);
    const partial = await fixture.service.read('extracted');
    const edited = await fixture.service.editPage(partial.id, partial.version, 1, 'fixed');
    expect(edited.errorCode).toBe(code);
  });
});

describe('review regressions: unknown picker size is checked by native inspect', () => {
  let fixture: ReturnType<typeof documentFixture>;
  afterEach(() => fixture.close());

  const healthy: DeviceState = { ...healthyDevice };
  const file = (id: string, extra: Partial<PickedFile> = {}): PickedFile => ({ id, name: `${id}.pdf`, uri: `content://picker/${id}`, kind: 'pdf', sizeBytes: 1000, pdfPages: 2, ...extra });

  function controller(storage: () => number | null = () => 5e9) {
    fixture = documentFixture();
    let id = 0;
    return new DocumentImportController({
      session: fixture.identity,
      createProcessor: (onProgress) => new DocumentProcessor({
        store: fixture.store, session: fixture.identity, createId: () => `import-${++id}`, now: () => 1000, sampleDevice: async () => healthy, onProgress,
      }),
      createSource: () => nativeSource(2),
      availableStorageBytes: storage,
    });
  }

  it.each([
    ['unknown size', { sizeBytes: null }],
    ['unknown size and pages', { sizeBytes: null, pdfPages: null }],
  ])('imports a file with %s', async (_label, extra) => {
    const items = await controller().importAll([file('a', extra as Partial<PickedFile>)]);
    expect(items[0].status).toBe('ready');
  });

  it.each([
    ['too large', { sizeBytes: 25_000_001 }],
    ['zero size', { sizeBytes: 0 }],
    ['too many pages', { pdfPages: 51 }],
  ])('still blocks a file whose known metadata is %s', async (_label, extra) => {
    await expect(controller().importAll([file('a', extra as Partial<PickedFile>)])).rejects.toThrow('ATTACHMENTS_INVALID');
  });

  it('unknown size still needs room for a full-size copy', async () => {
    const items = await controller(() => 1_000_000).importAll([file('a', { sizeBytes: null } as Partial<PickedFile>)]);
    expect(items[0].status).not.toBe('ready');
  });
});
