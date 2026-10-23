import { createHash } from 'node:crypto';
import { CloudJobRuntime, parseDocumentJobManifest, unavailableCloudJobAction, type CloudReference, type DocumentJobManifest, type DocumentJobSnapshot } from '../../document-jobs';
import { CLOUD_TEXT_LIMITS, createCloudSubmitter } from '../services/cloud-submission';
import type { SelectedContent } from '../types/document.types';

const sha256Hex = async (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
const content = (text = 'Họp đồ án thứ Hai 9h, phòng B2-301.'): SelectedContent =>
  ({ documentId: 'doc-1', version: 2, pages: [{ page: 1, text, method: 'text' }], text });

/** Backend `manifestFingerprint` reimplemented independently, so a key-order drift fails here. */
function backendFingerprint(manifest: DocumentJobManifest): string {
  const canonical = { version: 1, clientRequestId: manifest.clientRequestId, purpose: manifest.purpose, consentVersion: manifest.consentVersion,
    confirmed: true, referenceTime: manifest.referenceTime, timezone: manifest.timezone,
    files: manifest.files.map((file) => ({ fileId: file.fileId, mediaType: file.mediaType, byteLength: file.byteLength, sha256: file.sha256 })) };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function setup() {
  const refs = new Map<string, CloudReference>();
  const snapshot = (manifest: DocumentJobManifest, state: DocumentJobSnapshot['state'], accepted = false): DocumentJobSnapshot => ({
    version: 1, mode: 'remote', jobId: '55555555-5555-4555-8555-555555555555', clientRequestId: manifest.clientRequestId, state, stateVersion: 1,
    accepted, progress: null, deadline: '2026-10-24T00:00:00.000Z', expiresAt: '2026-10-24T00:00:00.000Z', error: null, retryAt: null });
  let created: DocumentJobManifest | null = null;
  const action = { ...unavailableCloudJobAction, mode: 'remote' as const,
    create: jest.fn(async (input: unknown) => { created = parseDocumentJobManifest(input); return snapshot(created, 'uploading'); }),
    lookup: jest.fn(async (_id: string) => created ? snapshot(created, 'uploading') : null),
    uploadInput: jest.fn(async (_job: string, _upload: unknown) => snapshot(created!, 'uploading')),
    submit: jest.fn(async (_job: string) => snapshot(created!, 'waiting_handler', true)) };
  const runtime = new CloudJobRuntime(action, { list: async () => [...refs.values()], put: async (ref) => { refs.set(ref.requestId, ref); }, remove: async (id) => { refs.delete(id); } },
    () => true, () => true);
  const files = new Map<string, string>();
  let next = 0;
  const options = { runtime, sha256Hex, createId: () => ids[next++], now: () => Date.parse('2026-10-23T02:00:00.000Z'), timezone: 'Asia/Ho_Chi_Minh', consentVersion: 'cloud-v1',
    writeText: jest.fn(async (name: string, text: string) => { files.set(`file:///cache/${name}`, text); return `file:///cache/${name}`; }),
    deleteFile: jest.fn(async (uri: string) => { files.delete(uri); }) };
  return { action, refs, files, options, submit: createCloudSubmitter(options), created: () => created! };
}

describe('cloud submission of selected text', () => {
  it('creates a valid manifest, uploads the exact text, submits and removes the temporary file', async () => {
    const s = setup();
    const receipt = await s.submit(content());
    expect(receipt).toMatchObject({ state: 'waiting_handler', accepted: true });
    const manifest = s.created();
    expect(manifest).toMatchObject({ clientRequestId: ids[0], purpose: 'extract-text', consentVersion: 'cloud-v1', timezone: 'Asia/Ho_Chi_Minh', referenceTime: '2026-10-23T02:00:00.000Z' });
    expect(manifest.fingerprint).toBe(backendFingerprint(manifest));
    const text = content().text;
    expect(manifest.files).toEqual([{ fileId: ids[1], mediaType: 'text/plain', byteLength: Buffer.byteLength(text, 'utf8'), sha256: await sha256Hex(text) }]);
    expect(s.options.writeText).toHaveBeenCalledWith(`${ids[1]}.txt`, text);
    expect(s.action.uploadInput).toHaveBeenCalledWith(expect.any(String), { fileId: ids[1], localUri: `file:///cache/${ids[1]}.txt`, byteLength: manifest.files[0].byteLength, sha256: manifest.files[0].sha256 });
    expect(s.files.size).toBe(0);
    expect(s.refs.get(ids[0])).toBeTruthy();
  });

  it('retries a failed upload with the same request ID instead of creating a second job', async () => {
    const s = setup();
    s.action.uploadInput.mockRejectedValueOnce(new Error('connection lost'));
    await expect(s.submit(content())).rejects.toThrow('connection lost');
    expect(s.files.size).toBe(0);
    await expect(s.submit(content())).resolves.toMatchObject({ state: 'waiting_handler' });
    expect(s.action.create).toHaveBeenCalledTimes(1);
    expect(s.action.lookup).toHaveBeenCalledWith(ids[0]);
    expect(s.action.uploadInput).toHaveBeenCalledTimes(2);
  });

  it('does not upload again when the job was already submitted', async () => {
    const s = setup();
    s.action.submit.mockRejectedValueOnce(new Error('timeout'));
    await expect(s.submit(content())).rejects.toThrow('timeout');
    s.action.lookup.mockImplementationOnce(async () => ({ ...(await s.action.submit.getMockImplementation()!('x')) }));
    await expect(s.submit(content())).resolves.toMatchObject({ state: 'waiting_handler' });
    expect(s.action.uploadInput).toHaveBeenCalledTimes(1);
  });

  it('starts a new request for different content', async () => {
    const s = setup();
    await s.submit(content('A'));
    await s.submit(content('B'));
    expect(s.action.create).toHaveBeenCalledTimes(2);
  });

  it('rejects empty and oversized text before any network or file write', async () => {
    const s = setup();
    await expect(s.submit(content('  \n'))).rejects.toMatchObject({ code: 'CLOUD_TEXT_EMPTY' });
    await expect(s.submit(content('x'.repeat(CLOUD_TEXT_LIMITS.characters + 1)))).rejects.toMatchObject({ code: 'CLOUD_TEXT_TOO_LARGE' });
    expect(s.action.create).not.toHaveBeenCalled();
    expect(s.options.writeText).not.toHaveBeenCalled();
    // Exactly at the character cap, with multi-byte Vietnamese text, is accepted.
    await expect(s.submit(content('ệ'.repeat(CLOUD_TEXT_LIMITS.characters)))).resolves.toBeTruthy();
    expect(s.created().files[0].byteLength).toBe(CLOUD_TEXT_LIMITS.characters * 3);
  });
});
