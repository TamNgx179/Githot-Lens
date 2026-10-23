import { createHash } from 'node:crypto';
import { HttpException } from '@nestjs/common';
export const JOB_LIMITS = { files: 3, fileBytes: 25_000_000, totalBytes: 75_000_000, pages: 50, dailyFiles: 5 } as const;
export type JobFile = { fileId: string; mediaType: string; byteLength: number; sha256: string; pages?: { start: number; end: number; total: number } };
export type JobManifest = { version: 1; clientRequestId: string; fingerprint: string; purpose: 'extract-text' | 'calendar-draft' | 'rag-index';
  consentVersion: string; confirmed: true; referenceTime: string; timezone: string; files: JobFile[] };
export function jobError(code: string, status = 400, retryAt?: string): never { throw new HttpException({ code, ...(retryAt ? { retryAt } : {}) }, status); }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
function shape(value: unknown, keys: string[]): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}
function integer(value: unknown, maximum: number, minimum = 1): value is number { return Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= maximum; }
export function manifestFingerprint(manifest: Omit<JobManifest, 'fingerprint'>): string {
  const canonical = { version: 1, clientRequestId: manifest.clientRequestId, purpose: manifest.purpose, consentVersion: manifest.consentVersion,
    confirmed: true, referenceTime: manifest.referenceTime, timezone: manifest.timezone,
    files: manifest.files.map(file => ({ fileId: file.fileId, mediaType: file.mediaType, byteLength: file.byteLength, sha256: file.sha256,
      ...(file.pages ? { pages: { start: file.pages.start, end: file.pages.end, total: file.pages.total } } : {}) })) };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
export function parseJobManifest(value: unknown): JobManifest {
  if (!shape(value, ['version', 'clientRequestId', 'fingerprint', 'purpose', 'consentVersion', 'confirmed', 'referenceTime', 'timezone', 'files']) ||
    value.version !== 1 || !uuid.test(value.clientRequestId) || !hash.test(value.fingerprint) ||
    !['extract-text', 'calendar-draft', 'rag-index'].includes(value.purpose) || value.confirmed !== true ||
    typeof value.consentVersion !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(value.consentVersion) ||
    typeof value.referenceTime !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value.referenceTime) ||
    !Number.isFinite(Date.parse(value.referenceTime)) || typeof value.timezone !== 'string' || value.timezone.length > 80 ||
    !Array.isArray(value.files) || !integer(value.files.length, 3)) return jobError('JOB_INPUT_INVALID');
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); } catch { return jobError('JOB_INPUT_INVALID'); }
  if (new Date(value.referenceTime).toISOString() !== (value.referenceTime.includes('.') ? value.referenceTime : value.referenceTime.replace('Z', '.000Z'))) return jobError('JOB_INPUT_INVALID');
  const seen = new Set<string>(); let total = 0;
  const files = value.files.map((file: unknown): JobFile => {
    if (!shape(file, ['fileId', 'mediaType', 'byteLength', 'sha256', 'pages']) || !uuid.test(file.fileId) || seen.has(file.fileId) ||
      !['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'].includes(file.mediaType) ||
      !integer(file.byteLength, JOB_LIMITS.fileBytes) || !hash.test(file.sha256)) return jobError('JOB_INPUT_INVALID');
    seen.add(file.fileId); total += file.byteLength;
    if (file.mediaType === 'application/pdf') {
      if (!shape(file.pages, ['start', 'end', 'total']) || !integer(file.pages.total, 50) || !integer(file.pages.start, file.pages.total) ||
        !integer(file.pages.end, file.pages.total, file.pages.start)) return jobError('JOB_INPUT_INVALID');
    } else if (file.pages !== undefined) return jobError('JOB_INPUT_INVALID');
    return { fileId: file.fileId, mediaType: file.mediaType, byteLength: file.byteLength, sha256: file.sha256,
      ...(file.pages ? { pages: { start: file.pages.start, end: file.pages.end, total: file.pages.total } } : {}) };
  });
  if (total > JOB_LIMITS.totalBytes) return jobError('JOB_INPUT_INVALID');
  const manifest = { ...value, files } as JobManifest;
  if (manifestFingerprint(manifest) !== manifest.fingerprint) return jobError('JOB_INPUT_INVALID');
  return manifest;
}
