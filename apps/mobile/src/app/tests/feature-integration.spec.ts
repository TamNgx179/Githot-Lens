import { createHash, randomUUID } from 'node:crypto';
import { CloudJobRuntime, type CloudReference } from '../../features/document-jobs/cloud-job-runtime';
import type { CloudJobAction, DocumentJobManifest, DocumentJobSnapshot } from '../../features/document-jobs/contracts';
import { createCloudJobApi } from '../../features/document-jobs/cloud-job-api';
import { createTextJobUploader, createRagJobClient, featureRequests, parseFeatureCapabilities } from '../feature-integration';
import { parseDocumentJobUpload } from '../../features/document-jobs/contracts';
import { setAppTimezonePreference } from '../../shared/preferences/timezone';
afterEach(() => setAppTimezonePreference('system'));

const sha256 = async (text: string) => createHash('sha256').update(text).digest('hex');
const cap = { version: 1 as const, chat: true, privateChat: false, ragIndex: true, ragAnswer: false,
  provider: { id: 'fake', model: 'synthetic', blocked: false }, disclosureVersion: 'integration-v1' };
function fixture() {
  let current = true, creates = 0, lookups = 0, writes = 0, uploads = 0, submits = 0, unknown = false;
  const refs = new Map<string, CloudReference>(), files = new Map<string, string>();
  let saved: DocumentJobSnapshot;
  const snapshot = (input: DocumentJobManifest): DocumentJobSnapshot => ({ version: 1, mode: 'remote', jobId: randomUUID(), clientRequestId: input.clientRequestId,
    state: 'uploading', stateVersion: 1, accepted: false, progress: null, error: null, retryAt: null,
    deadline: new Date(Date.now() + 60000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() });
  const action: CloudJobAction = { mode: 'remote', create: async input => { creates++; saved = snapshot(input as DocumentJobManifest); if (unknown) { unknown = false; throw new Error('lost response'); } return saved; },
    lookup: async () => { lookups++; return saved; }, status: async () => saved,
    uploadInput: async (_id, input) => { uploads++; parseDocumentJobUpload(input); expect(files.get(input.localUri)).toBeDefined(); return saved; },
    submit: async () => { submits++; saved = { ...saved, state: 'waiting_handler', accepted: true, stateVersion: 2 }; return saved; },
    remove: async () => ({ ...saved, state: 'deleted' }), cancel: async () => ({ ...saved, state: 'cancelled' }), result: async () => { throw new Error('not ready'); } };
  const runtime = new CloudJobRuntime(action, { list: async () => [...refs.values()], put: async ref => { refs.set(ref.requestId, ref); }, remove: async id => { refs.delete(id); } }, () => current, () => true);
  const upload = createTextJobUploader({ runtime, assertPurpose: async () => {}, current: () => current, id: randomUUID, sha256,
    writeText: async (name, text) => { writes++; const uri = `file:///cache/${name}`; files.set(uri, text); return uri; },
    deleteFile: async uri => { files.delete(uri); } });
  return { runtime, action, upload, refs, files, stop: () => { current = false; }, loseResponse: () => { unknown = true; },
    counts: () => ({ creates, lookups, writes, uploads, submits }) };
}
it('freezes consent timezone across asynchronous hashing and rejects a changed app context before create', async () => {
  setAppTimezonePreference('UTC'); const f = fixture();
  const upload = createTextJobUploader({ runtime: f.runtime, assertPurpose: async () => {}, current: () => true, id: randomUUID,
    sha256: async text => { setAppTimezonePreference('America/New_York'); return sha256(text); },
    writeText: async () => { throw new Error('must not upload'); }, deleteFile: async () => {} });
  await expect(upload('sample', 'calendar-draft', 'calendar-draft-demo-v1', undefined, undefined, 'UTC')).rejects.toThrow('TIMEZONE_CHANGED');
  expect(f.counts().creates).toBe(0);
});
it('checks purpose before creation and again after hashing; unsupported text never uploads', async () => {
  const f = fixture();
  const assertPurpose = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('JOB_UNAVAILABLE'));
  const upload = createTextJobUploader({ runtime: f.runtime, current: () => true, id: randomUUID, sha256, assertPurpose,
    writeText: jest.fn(async () => 'file:///unused'), deleteFile: async () => {} });
  await expect(upload('sample', 'extract-text', 'checked-text-v1')).rejects.toThrow('JOB_UNAVAILABLE');
  expect(f.counts()).toEqual({ creates: 0, lookups: 0, writes: 0, uploads: 0, submits: 0 });
  expect(assertPurpose).toHaveBeenNthCalledWith(1, 'extract-text');
});
it('does not upload bytes after capability changes following the create receipt', async () => {
  const f = fixture(), remove = jest.fn(async () => {});
  const assertPurpose = jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValue(new Error('JOB_UNAVAILABLE'));
  const upload = createTextJobUploader({ runtime: f.runtime, current: () => true, id: randomUUID, sha256, assertPurpose,
    writeText: async () => 'file:///temporary', deleteFile: remove });
  await expect(upload('sample', 'extract-text', 'checked-text-v1')).rejects.toThrow('JOB_UNAVAILABLE');
  expect(f.counts().creates).toBe(1); expect(f.counts().uploads).toBe(0); expect(f.counts().submits).toBe(0);
  expect(remove).toHaveBeenCalledWith('file:///temporary');
});
it('resumes pending calendar intent but creates a fresh reference context after a terminal result', async () => {
  setAppTimezonePreference('UTC'); const f = fixture();
  const first = await f.upload('tomorrow at09', 'calendar-draft', 'calendar-draft-demo-v1');
  await f.upload('tomorrow at09', 'calendar-draft', 'calendar-draft-demo-v1'); expect(f.counts().creates).toBe(1);
  await f.runtime.record({ ...first, state: 'succeeded', stateVersion: 3 });
  await f.upload('tomorrow at09', 'calendar-draft', 'calendar-draft-demo-v1'); expect(f.counts().creates).toBe(2);
  expect([...f.refs.values()].every(ref => ref.manifest.timezone === 'UTC')).toBe(true);
});
it('uploads exact Unicode once, persists accepted waiting receipt, cleans only its temporary copy', async () => {
  const f = fixture(); const result = await f.upload('Tài liệu mẫu 🌿', 'extract-text', 'checked-text-v1');
  expect(result.state).toBe('waiting_handler'); expect([...f.refs.values()][0].snapshot).toEqual(result);
  expect(f.counts()).toEqual({ creates: 1, lookups: 0, writes: 1, uploads: 1, submits: 1 }); expect(f.files.size).toBe(0);
  const manifest = [...f.refs.values()][0].manifest;
  expect(manifest.files[0].byteLength).toBe(Buffer.byteLength('Tài liệu mẫu 🌿'));
  const { fingerprint, ...unsigned } = manifest; expect(fingerprint).toBe(await sha256(JSON.stringify(unsigned)));
  await f.upload('Tài liệu mẫu 🌿', 'extract-text', 'checked-text-v1');
  expect(f.counts().creates).toBe(1); expect(f.counts().submits).toBe(1);
});
it('recovers a lost create response by persisted request lookup', async () => {
  const f = fixture(); f.loseResponse(); await expect(f.upload('demo', 'extract-text', 'v1')).rejects.toThrow('lost response');
  await f.upload('demo', 'extract-text', 'v1'); expect(f.counts()).toMatchObject({ creates: 1, lookups: 1, submits: 1 });
});
it('allows JSON overhead above 50k for RAG but refuses normal text >50k and envelopes >2MiB', async () => {
  const f = fixture(); await expect(f.upload('x'.repeat(50_001), 'extract-text', 'v1')).rejects.toMatchObject({ code: 'JOB_INPUT_INVALID' });
  await expect(f.upload('x'.repeat(50_001), 'rag-index', 'rag-demo-v1')).resolves.toMatchObject({ accepted: true });
  await expect(f.upload('x'.repeat(2 * 1024 * 1024 + 1), 'rag-index', 'rag-demo-v1')).rejects.toMatchObject({ code: 'JOB_INPUT_INVALID' });
});
it('does not upload after session invalidation or caller cancellation', async () => {
  const f = fixture(), controller = new AbortController(); controller.abort();
  await expect(f.upload('demo', 'rag-index', 'rag-demo-v1', controller.signal)).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
  f.stop(); await expect(f.upload('demo', 'extract-text', 'v1')).rejects.toMatchObject({ code: 'JOB_CANCELLED' }); expect(f.counts().creates).toBe(0);
});
it('refuses receipts for unknown request or wrong job and never regresses durable version', async () => {
  const f = fixture(), result = await f.upload('demo', 'extract-text', 'v1');
  await expect(f.runtime.record({ ...result, jobId: randomUUID() })).rejects.toMatchObject({ code: 'JOB_CONFLICT' });
  await expect(f.runtime.record({ ...result, clientRequestId: randomUUID() })).rejects.toMatchObject({ code: 'JOB_CONFLICT' });
  await f.runtime.record({ ...result, state: 'uploading', stateVersion: 1 }); expect([...f.refs.values()][0].snapshot?.state).toBe('waiting_handler');
});
it('checks capabilities strictly and rejects malformed/credential-bearing base URLs', () => {
  expect(parseFeatureCapabilities(cap)).toEqual(cap);
  expect(() => parseFeatureCapabilities({ ...cap, ragAnswer: 'true' })).toThrow('FEATURE_UNAVAILABLE');
  expect(() => featureRequests({ baseUrl: 'https://user:pass@example.invalid', current: () => true, token: async () => null, fetch: jest.fn(), allowHttp: false })).toThrow('INVALID_API_URL');
});
it('does not replay a mutation after unauthorized response or a stale token callback', async () => {
  const fetch = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })); let current = true;
  const request = featureRequests({ baseUrl: 'https://example.invalid', current: () => current, token: async () => 'synthetic', fetch, allowHttp: false });
  await expect(request('rag/indexes/demo', 'DELETE')).rejects.toThrow('FEATURE_UNAVAILABLE'); expect(fetch).toHaveBeenCalledTimes(1);
  const stale = featureRequests({ baseUrl: 'https://example.invalid', current: () => current, token: async () => { current = false; return 'synthetic'; }, fetch, allowHttp: false });
  await expect(stale('rag/indexes/demo', 'DELETE')).rejects.toThrow('SESSION_CHANGED'); expect(fetch).toHaveBeenCalledTimes(1);
});
it('keeps accepted waiting RAG as indexing, does not confuse missing index with incomplete job', async () => {
  const f = fixture(), request = jest.fn();
  const client = createRagJobClient({ upload: f.upload, runtime: f.runtime, capabilities: async () => cap, request });
  await expect(client.submit({ ownerId: 'demo', documentId: 'document', version: 1, consentId: 'consent', chunks: [] }, new AbortController().signal)).resolves.toEqual({ status: 'indexing' });
  await expect(client.status({ documentId: 'document', version: 1 }, new AbortController().signal)).resolves.toEqual({ status: 'indexing' });
  expect(request).not.toHaveBeenCalled();
});
it('refuses RAG before upload if capability gate is off and requires remote delete acknowledgment', async () => {
  const f = fixture(), request = jest.fn(async () => ({}));
  const client = createRagJobClient({ upload: f.upload, runtime: f.runtime, capabilities: async () => ({ ...cap, ragIndex: false }), request });
  await expect(client.submit({ ownerId: 'demo', documentId: 'document', version: 1, consentId: 'consent', chunks: [] }, new AbortController().signal)).rejects.toThrow('RAG_UNAVAILABLE');
  expect(f.counts().creates).toBe(0); await expect(client.remove({ documentId: 'document' }, new AbortController().signal)).rejects.toThrow('RAG_DELETE_PENDING');
});
it('persists RAG source before a lost receipt and requires writer cleanup before acknowledging index deletion', async () => {
  const f = fixture(), request = jest.fn(async () => ({ deleted: true })); f.loseResponse();
  const client = createRagJobClient({ upload: f.upload, runtime: f.runtime, capabilities: async () => cap, request });
  await expect(client.submit({ ownerId: 'demo', documentId: 'document', version: 1, consentId: 'consent', chunks: [] }, new AbortController().signal)).rejects.toThrow('lost response');
  expect([...f.refs.values()][0].source).toEqual({ documentId: 'document', version: 1 });
  await expect(client.remove({ documentId: 'document' }, new AbortController().signal)).rejects.toThrow('RAG_DELETE_PENDING');
  expect(request).not.toHaveBeenCalled();
  // Explicit retry has a located job; root fences/deletes it before the index endpoint.
  await expect(client.remove({ documentId: 'document' }, new AbortController().signal)).resolves.toBeUndefined();
  expect(request).toHaveBeenCalledTimes(1);
});
it('verifies typed RAG result digest and refuses mismatched/invalid result envelopes', async () => {
  const id = randomUUID(), output = { kind: 'rag-index', documentId: 'doc', version: 1, chunkCount: 2, embeddingModel: 'fake:model', dimensions: 2, expiresAt: new Date(Date.now() + 60000).toISOString(), reused: false };
  const value = { version: 1, mode: 'remote', jobId: id, resultVersion: 2, output, checksum: await sha256(JSON.stringify(output)) };
  const api = createCloudJobApi({ baseUrl: 'https://example.invalid', token: async () => 'synthetic', current: () => true, openInput: async () => null, sha256,
    fetch: async () => ({ ok: true, status: 200, json: async () => value }) });
  expect((await api.result(id)).output.kind).toBe('rag-index'); value.output.dimensions = -1;
  await expect(api.result(id)).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
});
it('aborts an in-flight cloud request on root lifecycle signal without retrying it', async () => {
  const controller = new AbortController(); let requestSignal: AbortSignal | undefined;
  const fetch = jest.fn(async (_url, init) => {
    requestSignal = init.signal;
    return new Promise<never>((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  });
  const api = createCloudJobApi({ baseUrl: 'https://example.invalid', token: async () => 'synthetic', current: () => true,
    openInput: async () => null, signal: () => controller.signal, fetch });
  const pending = api.status(randomUUID()); await Promise.resolve(); await Promise.resolve(); controller.abort();
  await expect(pending).rejects.toThrow('aborted'); expect(requestSignal?.aborted).toBe(true); expect(fetch).toHaveBeenCalledTimes(1);
});
