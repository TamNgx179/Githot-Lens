import { createHash } from 'node:crypto';
import type { RagChunkBatch } from '../../../../../backend/src/features/rag/rag.types';
import { RagIndexService, type RagIndexClient, type RagIndexConsent } from '../services/rag-index-service';
import { deferred, documentFixture } from './fixtures';

const sha256 = async (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function client(overrides: Partial<RagIndexClient> = {}) {
  const submitted: RagChunkBatch[] = [];
  const removed: string[] = [];
  const value: RagIndexClient = {
    submit: async (batch) => { submitted.push(batch); return { status: 'ready', expiresAt: Date.now() + 3_600_000 }; },
    status: async () => ({ status: 'ready' }),
    remove: async ({ documentId }) => { removed.push(documentId); },
    ...overrides,
  };
  return { value, submitted, removed };
}

describe('RAG index coordination on mobile', () => {
  let fixture: ReturnType<typeof documentFixture>;
  let now: number;
  afterEach(() => fixture.close());

  async function setup(indexClient = client()) {
    fixture = documentFixture();
    now = Date.now();
    const service = new RagIndexService({ documents: fixture.service, session: fixture.identity, client: indexClient.value, sha256, now: () => now });
    const document = await fixture.service.importText('Ghi chú.txt', 'Tâm phụ trách lịch. Thanh phụ trách chat.');
    const consent: RagIndexConsent = { id: 'rag-consent-1', ownerId: fixture.identity.ownerId, documentId: document.id, version: document.version, pages: [1], expiresAt: now + 60_000 };
    return { service, document, consent, indexClient };
  }

  it('submits one RagChunks v1 batch bound to owner/version/consent and becomes ready', async () => {
    const { service, document, consent, indexClient } = await setup();
    expect(await service.state(document.id)).toMatchObject({ phase: 'not_indexed', version: document.version });
    const state = await service.index(consent);
    expect(state).toMatchObject({ phase: 'ready', version: document.version, chunkCount: 1 });
    expect(indexClient.submitted).toHaveLength(1);
    const batch = indexClient.submitted[0];
    expect(batch).toMatchObject({ ownerId: fixture.identity.ownerId, documentId: document.id, version: document.version, consentId: 'rag-consent-1' });
    expect(batch.chunks[0].checksum).toBe(await sha256(batch.chunks[0].text));
    expect(await service.canAsk(document.id, document.version)).toBe(true);
  });

  it('editing the document makes the index stale; asking needs a new index', async () => {
    const { service, document, consent } = await setup();
    await service.index(consent);
    const edited = await fixture.service.editPage(document.id, document.version, 1, 'Nội dung mới');
    expect(await service.state(document.id)).toMatchObject({ phase: 'stale', version: edited.version });
    expect(await service.canAsk(document.id, document.version)).toBe(false);
    expect(await service.canAsk(document.id, edited.version)).toBe(false);
  });

  it('a version change during upload is never reported ready', async () => {
    const gate = deferred<{ status: 'ready' }>();
    const { service, document, consent } = await setup(client({ submit: () => gate.promise }));
    const pending = service.index(consent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.service.editPage(document.id, document.version, 1, 'Sửa giữa chừng');
    gate.resolve({ status: 'ready' });
    await expect(pending).rejects.toThrow('DOCUMENT_CHANGED');
    expect((await service.state(document.id)).phase).toBe('stale');
  });

  it.each<[string, (consent: RagIndexConsent) => RagIndexConsent]>([
    ['another owner', (c) => ({ ...c, ownerId: 'owner-b' })],
    ['expired consent', (c) => ({ ...c, expiresAt: Date.now() - 1 })],
    ['no pages', (c) => ({ ...c, pages: [] })],
    ['empty id', (c) => ({ ...c, id: '' })],
  ])('refuses %s without uploading', async (_name, change) => {
    const indexClient = client();
    const { service, consent } = await setup(indexClient);
    await expect(service.index(change(consent))).rejects.toThrow('CONSENT_REQUIRED');
    expect(indexClient.submitted).toHaveLength(0);
  });

  it('consent for an old version is refused by document selection', async () => {
    const indexClient = client();
    const { service, document, consent } = await setup(indexClient);
    await fixture.service.editPage(document.id, document.version, 1, 'v2');
    await expect(service.index(consent)).rejects.toThrow();
    expect(indexClient.submitted).toHaveLength(0);
    expect((await service.state(document.id)).phase).not.toBe('ready');
  });

  it('expired index reports stale; refresh maps missing and failed server states', async () => {
    let remote: Awaited<ReturnType<RagIndexClient['status']>> = { status: 'indexing' };
    const { service, document, consent } = await setup(client({
      submit: async () => ({ status: 'indexing' }), status: async () => remote,
    }));
    expect((await service.index(consent)).phase).toBe('indexing');
    remote = { status: 'ready', expiresAt: now + 1000 };
    expect((await service.refresh(document.id)).phase).toBe('ready');
    now += 2000;
    expect(await service.state(document.id)).toMatchObject({ phase: 'stale', errorCode: 'INDEX_EXPIRED' });
    now -= 2000;
    remote = { status: 'failed', errorCode: 'EMBEDDING_QUOTA' };
    expect(await service.refresh(document.id)).toMatchObject({ phase: 'failed', errorCode: 'EMBEDDING_QUOTA' });
  });

  it('forget drops local state first and reports pending remote cleanup on failure', async () => {
    const failing = client({ remove: async () => { throw new Error('offline'); } });
    const { service, document, consent } = await setup(failing);
    await service.index(consent);
    expect(await service.forget(document.id)).toBe('cleanup_pending');
    expect(await service.canAsk(document.id, document.version)).toBe(false);
    expect((await service.state(document.id)).phase).toBe('cleanup_pending');
  });

  it('an attempt that failed before upload needs no remote cleanup, so an offline delete is not blocked', async () => {
    const remove = jest.fn(async () => { throw new Error('offline'); });
    const indexClient = client({ remove });
    const { service, document, consent } = await setup(indexClient);
    // Page 2 does not exist: selection fails locally before any text is chunked or submitted.
    await expect(service.index({ ...consent, pages: [2] })).rejects.toThrow('PAGE_NOT_READY');
    expect(await service.state(document.id)).toMatchObject({ phase: 'failed', errorCode: 'PAGE_NOT_READY' });
    expect(indexClient.submitted).toHaveLength(0);
    expect(await service.forget(document.id)).toBe('nothing_to_remove');
    expect(remove).not.toHaveBeenCalled();
    expect((await service.state(document.id)).phase).toBe('not_indexed');
  });

  it('a failed submit may have reached the server and still requires acknowledged removal', async () => {
    const remove = jest.fn(async () => { throw new Error('offline'); });
    const { service, document, consent } = await setup(client({ submit: async () => { throw new Error('timeout'); }, remove }));
    await expect(service.index(consent)).rejects.toThrow('INDEX_FAILED');
    expect(await service.forget(document.id)).toBe('cleanup_pending');
    expect(remove).toHaveBeenCalledTimes(1);
    expect((await service.state(document.id)).phase).toBe('cleanup_pending');
  });

  it('forget removes remotely when possible; never-indexed documents need no call', async () => {
    const indexClient = client();
    const { service, document, consent } = await setup(indexClient);
    expect(await service.forget(document.id)).toBe('nothing_to_remove');
    await service.index(consent);
    expect(await service.forget(document.id)).toBe('removed');
    expect(indexClient.removed).toEqual([document.id]);
    expect((await service.state(document.id)).phase).toBe('not_indexed');
  });

  it('cancel and session change stop indexing without a ready state', async () => {
    const gate = deferred<{ status: 'ready' }>();
    const { service, document, consent } = await setup(client({ submit: (_batch, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      void gate.promise.then(resolve);
    }) }));
    const pending = service.index(consent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(service.index(consent)).rejects.toThrow('INDEX_BUSY');
    service.cancel(document.id);
    await expect(pending).rejects.toThrow('CANCELLED');
    expect((await service.state(document.id)).phase).toBe('failed');
    fixture.identity.invalidate();
    await expect(service.state(document.id)).rejects.toThrow('SESSION_CHANGED');
  });

  it('records a defensive page snapshot and refuses another selected page set', async () => {
    const { service, document, consent } = await setup();
    const original = [1];
    const pending = service.index({ ...consent, pages: original });
    original[0] = 50;
    const result = await pending;
    result.pages![0] = 2;
    const state = await service.state(document.id);
    expect(state.pages).toEqual([1]);
    state.pages![0] = 3;
    expect(await service.canAsk(document.id, document.version, [1])).toBe(true);
    expect(await service.canAsk(document.id, document.version, [2])).toBe(false);
    expect(await service.canAsk(document.id, document.version, [1, 1])).toBe(false);
  });

  it('a refresh started before forgetting cannot resurrect a removed index', async () => {
    const gate = deferred<{ status: 'ready' }>();
    const { service, document, consent } = await setup(client({ status: () => gate.promise }));
    await service.index(consent);
    const pending = service.refresh(document.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await service.forget(document.id);
    gate.resolve({ status: 'ready' });
    expect((await pending).phase).toBe('not_indexed');
    expect(await service.canAsk(document.id, document.version)).toBe(false);
  });

  it('an index response after forget cannot overwrite pending remote cleanup', async () => {
    const gate = deferred<{ status: 'ready' }>();
    const { service, document, consent } = await setup(client({ submit: () => gate.promise, remove: async () => { throw new Error('offline'); } }));
    const pending = service.index(consent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await service.forget(document.id)).toBe('cleanup_pending');
    gate.resolve({ status: 'ready' });
    await expect(pending).rejects.toThrow('CANCELLED');
    expect((await service.state(document.id)).phase).toBe('cleanup_pending');
  });

  it('old cancellation cannot remove the active slot of an index started after reset', async () => {
    const old = deferred<{ status: 'ready' }>();
    const fresh = deferred<{ status: 'ready' }>();
    let calls = 0;
    const { service, document, consent } = await setup(client({ submit: () => ++calls === 1 ? old.promise : fresh.promise }));
    const first = service.index(consent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.reset();
    const second = service.index(consent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    old.resolve({ status: 'ready' });
    await expect(first).rejects.toThrow('CANCELLED');
    await expect(service.index(consent)).rejects.toThrow('INDEX_BUSY');
    fresh.resolve({ status: 'ready' });
    expect((await second).phase).toBe('ready');
    expect(await service.canAsk(document.id, document.version)).toBe(true);
  });

  it('blocks a replacement index until in-flight remote removal completes', async () => {
    const gate = deferred<void>();
    const remove = jest.fn(() => gate.promise);
    const { service, consent } = await setup(client({ remove }));
    await service.index(consent);
    const first = service.forget(consent.documentId);
    const second = service.forget(consent.documentId);
    await expect(service.index(consent)).rejects.toThrow('INDEX_BUSY');
    expect(remove).toHaveBeenCalledTimes(1);
    gate.resolve();
    expect(await first).toBe('removed'); expect(await second).toBe('removed');
    await expect(service.index(consent)).resolves.toMatchObject({ phase: 'ready' });
  });

  it('keeps pending remote cleanup visible after a local edit', async () => {
    const { service, document, consent } = await setup(client({ remove: async () => { throw new Error('offline'); } }));
    await service.index(consent);
    const edited = await fixture.service.editPage(document.id, document.version, 1, 'Corrected content');
    expect(await service.forget(document.id)).toBe('cleanup_pending');
    expect(await service.state(document.id)).toMatchObject({ phase: 'cleanup_pending', version: edited.version });
    expect(await service.canAsk(document.id, edited.version)).toBe(false);
  });
});
