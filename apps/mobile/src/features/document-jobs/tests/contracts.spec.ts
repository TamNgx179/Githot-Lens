import { DOCUMENT_JOB_LIMITS, parseDocumentJobManifest, parseDocumentJobUpload, unavailableCloudJobAction } from '../index';
import * as publicApi from '../index';
const id = (n: number) => `ec178889-53c2-4d51-b2e1-${String(n).padStart(12, '0')}`;
export const manifest = () => ({ version: 1, clientRequestId: id(1), fingerprint: 'a'.repeat(64), purpose: 'extract-text',
  consentVersion: 'documents-v1', confirmed: true, referenceTime: '2026-10-16T12:00:00Z', timezone: 'Asia/Ho_Chi_Minh',
  files: [{ fileId: id(2), mediaType: 'application/pdf', byteLength: 25_000_000, sha256: 'b'.repeat(64), pages: { start: 1, end: 50, total: 50 } }] });
it('accepts exact decimal byte/page/file limits and freezes a detached normalized manifest', () => {
  expect(DOCUMENT_JOB_LIMITS).toEqual({ files: 3, fileBytes: 25_000_000, totalBytes: 75_000_000, pdfPages: 50 });
  const input = manifest(); input.files = [2, 3, 4].map(n => ({ ...input.files[0], fileId: id(n) }));
  const parsed = parseDocumentJobManifest(input); expect(parsed.files).toHaveLength(3);
  expect(Object.isFrozen(parsed.files)).toBe(true); expect(Object.isFrozen(parsed.files[0].pages)).toBe(true);
  input.files[0].pages.end = 1; expect(parsed.files[0].pages?.end).toBe(50);
});
const invalid = () => {
  const m = manifest(), file = m.files[0];
  return [null, [], {}, { ...m, version: 2 }, { ...m, owner: 'forged' }, { ...m, path: '/server/private' },
    { ...m, url: 'https://example.invalid/private' }, { ...m, confirmed: false }, { ...m, consentVersion: '' },
    { ...m, clientRequestId: 'bad' }, { ...m, fingerprint: 'bad' }, { ...m, purpose: { toString: () => 'extract-text' } },
    { ...m, referenceTime: '2026-02-30T12:00:00Z' }, { ...m, referenceTime: '2026-10-16T25:00:00Z' },
    { ...m, timezone: 'Not/AZone' }, { ...m, files: [] }, { ...m, files: [file, file] },
    { ...m, files: [2, 3, 4, 5].map(n => ({ ...file, fileId: id(n) })) },
    ...[0, -1, 25_000_001, 1.5, '12', Infinity].map(byteLength => ({ ...m, files: [{ ...file, byteLength }] })),
    { ...m, files: [{ ...file, mediaType: { toString: () => 'application/pdf' } }] },
    ...[{ start: 0, end: 50, total: 50 }, { start: 2, end: 1, total: 50 }, { start: 1, end: 51, total: 51 }].map(pages => ({ ...m, files: [{ ...file, pages }] })),
    { ...m, files: [{ ...file, pages: undefined }] }, { ...m, files: [{ ...file, mediaType: 'text/plain' }] },
    { ...m, files: [{ ...file, localUri: 'file:///not-server-data' }] }, Object.assign(Object.create({ inherited: true }), m)];
};
it.each(invalid())('rejects invalid or forged manifest %#', value => {
  expect(() => parseDocumentJobManifest(value)).toThrow('JOB_INPUT_INVALID');
});
it('accepts supported non-PDF formats without page fields', () => {
  for (const mediaType of ['text/plain', 'image/jpeg', 'image/png', 'image/webp']) {
    const { pages, ...file } = manifest().files[0];
    expect(parseDocumentJobManifest({ ...manifest(), files: [{ ...file, mediaType }] }).files[0].mediaType).toBe(mediaType);
  }
});
it.each(['https://example.invalid/a', '/etc/private', 'file://', 'content://with space', 'javascript:bad'])('refuses non-local or malformed upload URI %s', localUri => {
  const { fileId, byteLength, sha256 } = manifest().files[0];
  expect(() => parseDocumentJobUpload({ fileId, byteLength, sha256, localUri })).toThrow('JOB_INPUT_INVALID');
});
it('accepts local upload metadata but rejects extra authority fields', () => {
  const { fileId, byteLength, sha256 } = manifest().files[0];
  for (const localUri of ['file:///synthetic.pdf', 'content://documents/2']) expect(parseDocumentJobUpload({ fileId, byteLength, sha256, localUri }).localUri).toBe(localUri);
  expect(() => parseDocumentJobUpload({ fileId, byteLength, sha256, localUri: 'file:///a', owner: 'forged' })).toThrow('JOB_INPUT_INVALID');
});
it('fails every unavailable production action without a fake acceptance or exported fixture', async () => {
  expect(unavailableCloudJobAction.mode).toBe('unavailable'); expect(publicApi).not.toHaveProperty('createDocumentJobsFixture');
  for (const name of ['create', 'uploadInput', 'submit', 'lookup', 'status', 'result', 'cancel', 'remove'] as const) {
    const call = unavailableCloudJobAction[name] as (...args: any[]) => Promise<unknown>;
    await expect(call('synthetic-id', {})).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
  }
});
