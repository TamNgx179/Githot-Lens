/** Client integration port v1. These are not implemented HTTP routes or permission grants. */
export const DOCUMENT_JOB_CONTRACT_VERSION = 1 as const;
export const DOCUMENT_JOB_LIMITS = Object.freeze({ files: 3, fileBytes: 25_000_000, totalBytes: 75_000_000, pdfPages: 50 });
export type DocumentPurpose = 'extract-text' | 'calendar-draft' | 'rag-index';
export type DocumentJobState = 'uploading' | 'waiting_handler' | 'dispatch_pending' | 'queued' | 'processing' | 'succeeded' | 'failed' |
  'cancel_requested' | 'cancelled' | 'deletion_pending' | 'deleted' | 'expired';
export type DocumentJobErrorCode = 'JOB_UNAVAILABLE' | 'JOB_INPUT_INVALID' | 'JOB_NOT_FOUND' | 'JOB_CONFLICT' | 'JOB_NOT_READY' |
  'JOB_EXPIRED' | 'JOB_QUOTA_EXCEEDED' | 'JOB_PERMISSION_REQUIRED' | 'JOB_CANCELLED' | 'JOB_FIXTURE_LIMIT';
export class DocumentJobError extends Error {
  constructor(readonly code: DocumentJobErrorCode, readonly retryAt: string | null = null) { super(code); }
}
export type DocumentFileRef = Readonly<{
  fileId: string; mediaType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | 'text/plain';
  byteLength: number; sha256: string; pages?: Readonly<{ start: number; end: number; total: number }>;
}>;
export type DocumentJobManifest = Readonly<{
  version: 1; clientRequestId: string; fingerprint: string; purpose: DocumentPurpose; consentVersion: string;
  confirmed: true; referenceTime: string; timezone: string; files: readonly DocumentFileRef[];
}>;
export type DocumentJobSnapshot = Readonly<{
  version: 1; mode: 'remote' | 'fixture'; jobId: string; clientRequestId: string; state: DocumentJobState;
  stateVersion: number; accepted: boolean; progress: number | null; deadline: string; expiresAt: string;
  error: DocumentJobErrorCode | null; retryAt: string | null;
  runtimeVersion?: 2; executions?: number; stage?: string;
  diagnostic?: import('./job-diagnostic').DocumentJobDiagnostic;
}>;
export type DocumentJobResult = Readonly<{
  version: 1; mode: 'remote' | 'fixture'; jobId: string; resultVersion: number; checksum: string;
  output: Readonly<import('../../app/calendar-document').CalendarDocumentOutput | { kind: 'extracted-text'; text: string } | { kind: 'rag-index'; documentId: string; version: number;
    chunkCount: number; embeddingModel: string; dimensions: number; expiresAt: string; reused: boolean }>;
}>;
/** Local URI is opened only by a future mobile uploader, never forwarded as a server path/URL.
 * Validation of declared bytes/hash does not prove actual file contents; the server must stream/verify them. */
export type DocumentJobUpload = Readonly<{ fileId: string; localUri: string; byteLength: number; sha256: string }>;
export interface CloudJobAction {
  readonly mode: 'remote' | 'fixture' | 'unavailable';
  create(input: unknown): Promise<DocumentJobSnapshot>;
  uploadInput(jobId: string, input: DocumentJobUpload): Promise<DocumentJobSnapshot>;
  submit(jobId: string): Promise<DocumentJobSnapshot>;
  lookup(clientRequestId: string): Promise<DocumentJobSnapshot | null>;
  status(jobId: string): Promise<DocumentJobSnapshot>;
  result(jobId: string): Promise<DocumentJobResult>;
  cancel(jobId: string): Promise<DocumentJobSnapshot>;
  remove(jobId: string): Promise<DocumentJobSnapshot>;
}
export const JOB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
function object(value: unknown, allowed: string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)) && Object.keys(value).every(key => allowed.includes(key)));
}
const integer = (value: unknown, min: number, max: number): value is number => Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
const fail = (): never => { throw new DocumentJobError('JOB_INPUT_INVALID'); };
export function parseDocumentJobManifest(value: unknown): DocumentJobManifest {
  if (!object(value, ['version', 'clientRequestId', 'fingerprint', 'purpose', 'consentVersion', 'confirmed', 'referenceTime', 'timezone', 'files']) ||
    value.version !== 1 || typeof value.clientRequestId !== 'string' || !JOB_UUID.test(value.clientRequestId) || typeof value.fingerprint !== 'string' || !digest.test(value.fingerprint) ||
    typeof value.purpose !== 'string' || !['extract-text', 'calendar-draft', 'rag-index'].includes(value.purpose) || value.confirmed !== true ||
    typeof value.consentVersion !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(value.consentVersion) ||
    typeof value.referenceTime !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value.referenceTime) || !Number.isFinite(Date.parse(value.referenceTime)) ||
    typeof value.timezone !== 'string' || value.timezone.length > 80 || !value.timezone || !Array.isArray(value.files) || value.files.length < 1 || value.files.length > DOCUMENT_JOB_LIMITS.files) return fail();
  if (new Date(value.referenceTime).toISOString() !== (value.referenceTime.includes('.') ? value.referenceTime : value.referenceTime.replace('Z', '.000Z'))) return fail();
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); } catch { return fail(); }
  const seen = new Set<string>(); let total = 0;
  const files = value.files.map((file: unknown): DocumentFileRef => {
    if (!object(file, ['fileId', 'mediaType', 'byteLength', 'sha256', 'pages']) || typeof file.fileId !== 'string' || !JOB_UUID.test(file.fileId) || seen.has(file.fileId) ||
      typeof file.mediaType !== 'string' || !['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'].includes(file.mediaType) ||
      !integer(file.byteLength, 1, DOCUMENT_JOB_LIMITS.fileBytes) || typeof file.sha256 !== 'string' || !digest.test(file.sha256)) return fail();
    seen.add(file.fileId); total += file.byteLength;
    let pages: DocumentFileRef['pages'];
    if (file.mediaType === 'application/pdf') {
      if (!object(file.pages, ['start', 'end', 'total']) || !integer(file.pages.total, 1, DOCUMENT_JOB_LIMITS.pdfPages) ||
        !integer(file.pages.start, 1, file.pages.total) || !integer(file.pages.end, file.pages.start, file.pages.total)) return fail();
      pages = Object.freeze({ start: file.pages.start, end: file.pages.end, total: file.pages.total });
    } else if (file.pages !== undefined) return fail();
    return Object.freeze({ fileId: file.fileId, mediaType: file.mediaType as DocumentFileRef['mediaType'], byteLength: file.byteLength, sha256: file.sha256, ...(pages ? { pages } : {}) });
  });
  if (total > DOCUMENT_JOB_LIMITS.totalBytes) return fail();
  return Object.freeze({ version: 1, clientRequestId: value.clientRequestId, fingerprint: value.fingerprint, purpose: value.purpose as DocumentPurpose,
    consentVersion: value.consentVersion, confirmed: true, referenceTime: value.referenceTime, timezone: value.timezone, files: Object.freeze(files) });
}
export function parseDocumentJobUpload(value: unknown): DocumentJobUpload {
  if (!object(value, ['fileId', 'localUri', 'byteLength', 'sha256']) || typeof value.fileId !== 'string' || !JOB_UUID.test(value.fileId) ||
    typeof value.localUri !== 'string' || value.localUri.length > 4096 || !/^(?:file|content):\/\/[^\s]+$/.test(value.localUri) ||
    !integer(value.byteLength, 1, DOCUMENT_JOB_LIMITS.fileBytes) || typeof value.sha256 !== 'string' || !digest.test(value.sha256)) return fail();
  return Object.freeze({ fileId: value.fileId, localUri: value.localUri, byteLength: value.byteLength, sha256: value.sha256 });
}
/** No fake success until document-job runtime is delivered. No network calls or provider fallback. */
const unavailable = async (): Promise<never> => { throw new DocumentJobError('JOB_UNAVAILABLE'); };
export const unavailableCloudJobAction: CloudJobAction = Object.freeze({ mode: 'unavailable', create: unavailable, uploadInput: unavailable,
  submit: unavailable, lookup: unavailable, status: unavailable, result: unavailable, cancel: unavailable, remove: unavailable });
