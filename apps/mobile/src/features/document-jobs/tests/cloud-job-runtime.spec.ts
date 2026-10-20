import { CloudJobRuntime, type CloudReference, type CloudReferences } from '../cloud-job-runtime';
import { createCloudJobApi } from '../cloud-job-api';
import { unavailableCloudJobAction, type DocumentJobSnapshot, type DocumentJobManifest } from '../contracts';
const id = 'e15ca6f7-ebcb-4da9-a9ef-cf81d119a932';
const manifest: DocumentJobManifest = { version: 1, clientRequestId: id, fingerprint: 'a'.repeat(64), purpose: 'extract-text', consentVersion: 'v1', confirmed: true,
  referenceTime: '2026-10-19T00:00:00Z', timezone: 'UTC', files: [{ fileId: id, mediaType: 'text/plain', byteLength: 4, sha256: 'b'.repeat(64) }] };
const snapshot: DocumentJobSnapshot = { version: 1, mode: 'remote', jobId: id, clientRequestId: id, state: 'queued', stateVersion: 1, accepted: true,
  deadline: '2026-10-20T00:00:00Z', expiresAt: '2026-10-20T00:00:00Z', progress: null, error: null, retryAt: null };
function setup() {
  const values = new Map<string, CloudReference>();
  const refs: CloudReferences = { list: async () => [...values.values()], put: async ref => { values.set(ref.requestId, ref); }, remove: async id => { values.delete(id); } };
  const action = { ...unavailableCloudJobAction, mode: 'remote' as const, create: jest.fn(async () => snapshot), lookup: jest.fn(async () => null as DocumentJobSnapshot | null),
    status: jest.fn(async () => snapshot), remove: jest.fn(async () => ({ ...snapshot, state: 'deleted' as const })) };
  let current = true, foreground = true;
  return { values, refs, action, runtime: new CloudJobRuntime(action, refs, () => current, () => foreground),
    invalidate: () => { current = false; }, background: () => { foreground = false; } };
}
it('persists the request before network and looks up an unknown outcome before any explicit re-submit', async () => {
  const s = setup(); s.action.create.mockRejectedValueOnce(new Error('connection lost'));
  await expect(s.runtime.create(manifest)).rejects.toThrow('connection lost');
  expect(s.values.get(id)?.snapshot).toBeNull();
  s.action.lookup.mockResolvedValueOnce(snapshot);
  expect(await s.runtime.create(manifest)).toEqual(snapshot);
  expect(s.action.create).toHaveBeenCalledTimes(1);
});
it('coalesces foreground status by job and stops requesting terminal jobs', async () => {
  const s = setup(); await s.runtime.create(manifest);
  const ref = s.values.get(id)!;
  await Promise.all([s.runtime.refresh(ref), s.runtime.refresh(ref)]);
  expect(s.action.status).toHaveBeenCalledTimes(1);
  await s.runtime.refresh({ ...ref, snapshot: { ...snapshot, state: 'succeeded' } });
  s.background(); await s.runtime.refresh(ref);
  expect(s.action.status).toHaveBeenCalledTimes(1);
});
it('retains a durable offline deletion intent until the server acknowledges physical cleanup', async () => {
  const s = setup(); await s.runtime.create(manifest); s.action.remove.mockRejectedValueOnce(new Error('offline'));
  await expect(s.runtime.remove(id)).rejects.toThrow('offline');
  expect(s.values.get(id)?.deleteRequested).toBe(true);
  await s.runtime.refresh(s.values.get(id)!);
  expect(s.values.has(id)).toBe(false);
});
it('refuses late reads/writes after session invalidation', async () => {
  const s = setup(); let resolve!: (value: DocumentJobSnapshot) => void;
  s.action.create.mockImplementationOnce(() => new Promise(accept => { resolve = accept; }));
  const creating = s.runtime.create(manifest);
  await new Promise(accept => setImmediate(accept));
  s.invalidate(); resolve(snapshot);
  await expect(creating).rejects.toMatchObject({ code: 'JOB_PERMISSION_REQUIRED' });
  expect(s.values.get(id)?.snapshot).toBeNull();
});
it('never sends a local URI as a server URL or retries a mutation automatically', async () => {
  const fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => snapshot }));
  const body = { syntheticBlob: true };
  const api = createCloudJobApi({ baseUrl: 'https://api.example.invalid', current: () => true, token: async () => 'synthetic', fetch, openInput: async () => body });
  await api.uploadInput(id, { fileId: id, localUri: 'content://synthetic-private-source', byteLength: 4, sha256: 'b'.repeat(64) });
  expect(fetch).toHaveBeenCalledWith(`https://api.example.invalid/v1/document-jobs/${id}/input?fileId=${id}`, expect.objectContaining({ method: 'PUT', body }));
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('verifies the result checksum before returning content for import', async () => {
  const value = { version: 1, mode: 'remote', jobId: id, resultVersion: 1, checksum: 'b'.repeat(64), output: { kind: 'extracted-text', text: 'synthetic' } };
  const api = createCloudJobApi({ baseUrl: 'https://api.example.invalid', current: () => true, token: async () => 'synthetic',
    fetch: async () => ({ ok: true, status: 200, json: async () => value }), openInput: async () => null, sha256: async () => 'a'.repeat(64) });
  await expect(api.result(id)).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
  value.checksum = 'a'.repeat(64);
  expect(await api.result(id)).toEqual(value);
});
it('preserves a known quota reset without inventing one for unavailable service errors', async () => {
  const retryAt = '2026-10-20T00:00:00.000Z';
  const api = createCloudJobApi({ baseUrl: 'https://api.example.invalid', current: () => true, token: async () => 'synthetic',
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ code: 'JOB_QUOTA_EXCEEDED', retryAt }) }), openInput: async () => null });
  await expect(api.create(manifest)).rejects.toMatchObject({ code: 'JOB_QUOTA_EXCEEDED', retryAt });
});
it('preserves waiting_handler as durable accepted but not processed work and keeps foreground status coalesced', async () => {
  const waiting = { ...snapshot, state: 'waiting_handler' as const };
  const fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => waiting }));
  const api = createCloudJobApi({ baseUrl: 'https://api.example.invalid', current: () => true, token: async () => 'synthetic', fetch, openInput: async () => null });
  const s = setup(); const runtime = new CloudJobRuntime(api, s.refs, () => true, () => true);
  expect(await runtime.create(manifest)).toEqual(waiting);
  const resumed = new CloudJobRuntime(api, s.refs, () => true, () => true);
  const ref = (await resumed.list())[0]; expect(ref.snapshot).toMatchObject({ accepted: true, state: 'waiting_handler', progress: null });
  await Promise.all([resumed.refresh(ref), resumed.refresh(ref)]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await resumed.list())[0].snapshot?.state).toBe('waiting_handler');
});
