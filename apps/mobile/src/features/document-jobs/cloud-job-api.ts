import { DocumentJobError, parseDocumentJobUpload, type CloudJobAction, type DocumentJobSnapshot, type DocumentJobResult } from './contracts';
import { validCalendarDocumentOutput } from '../../app/calendar-document';
import { parseCloudCapabilities, type CloudCapabilities } from './cloud-capabilities';
import { parseJobDiagnostic } from './job-diagnostic';

type Response = { ok: boolean; status: number; json(): Promise<unknown> };
export type CloudFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: unknown; signal: AbortSignal }) => Promise<Response>;
export function createCloudJobApi(options: { baseUrl: string; current(): boolean; token(): Promise<string | null>;
  fetch: CloudFetch; openInput(uri: string): Promise<unknown>; sha256?(text: string): Promise<string>; allowHttp?: boolean; signal?(): AbortSignal }): CloudJobAction & { capabilities(): Promise<CloudCapabilities> } {
  const url = new URL(options.baseUrl);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && options.allowHttp)) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_API_URL');
  const base = options.baseUrl.replace(/\/$/, '') + '/v1/document-jobs';
  const check = () => { if (!options.current()) throw new DocumentJobError('JOB_PERMISSION_REQUIRED'); };
  const request = async (path: string, method = 'GET', input?: unknown, binary = false): Promise<any> => {
    check(); const token = await options.token(); check();
    if (!token) throw new DocumentJobError('JOB_PERMISSION_REQUIRED');
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15_000);
    const parent = options.signal?.(), abort = () => controller.abort();
    parent?.addEventListener('abort', abort, { once: true });
    if (parent?.aborted) controller.abort();
    try {
      if (controller.signal.aborted) throw new DocumentJobError('JOB_CANCELLED');
      const response = await options.fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`,
        'Content-Type': binary ? 'application/octet-stream' : 'application/json' }, signal: controller.signal,
        ...(input !== undefined ? { body: binary ? input : JSON.stringify(input) } : {}) });
      check(); const value = await response.json(); check();
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new DocumentJobError('JOB_PERMISSION_REQUIRED');
        const code = value && typeof value === 'object' ? (value as { code?: string }).code : '';
        const allowed = ['JOB_INPUT_INVALID', 'JOB_NOT_FOUND', 'JOB_CONFLICT', 'JOB_NOT_READY', 'JOB_EXPIRED', 'JOB_QUOTA_EXCEEDED', 'JOB_PERMISSION_REQUIRED', 'JOB_CANCELLED'];
        const retryAt = value && typeof value === 'object' ? (value as { retryAt?: unknown }).retryAt : null;
        throw new DocumentJobError(allowed.includes(code ?? '') ? code as DocumentJobError['code'] : 'JOB_UNAVAILABLE',
          typeof retryAt === 'string' && Number.isFinite(Date.parse(retryAt)) ? retryAt : null);
      }
      return value;
    } finally { clearTimeout(timer); parent?.removeEventListener('abort', abort); }
  };
  const segment = (id: string) => { if (!/^[a-f0-9-]{36}$/i.test(id)) throw new DocumentJobError('JOB_INPUT_INVALID'); return '/' + id; };
  const snapshot = (value: any): DocumentJobSnapshot => {
    if (!value || value.version !== 1 || value.mode !== 'remote' || !/^[a-f0-9-]{36}$/i.test(value.jobId) ||
      !['uploading', 'waiting_handler', 'dispatch_pending', 'queued', 'processing', 'succeeded', 'failed', 'cancel_requested', 'cancelled', 'deletion_pending', 'deleted', 'expired'].includes(value.state) ||
      !Number.isSafeInteger(value.stateVersion) || value.stateVersion < 1 || typeof value.accepted !== 'boolean' ||
      !Number.isFinite(Date.parse(value.deadline)) || !Number.isFinite(Date.parse(value.expiresAt))) throw new DocumentJobError('JOB_UNAVAILABLE');
    return { version: 1, mode: 'remote', jobId: value.jobId, clientRequestId: value.clientRequestId,
      state: value.state, stateVersion: value.stateVersion, accepted: value.accepted,
      deadline: value.deadline, expiresAt: value.expiresAt,
      progress: typeof value.progress === 'number' && Number.isFinite(value.progress) && value.progress >= 0 && value.progress <= 1 ? value.progress : null,
      error: ['JOB_UNAVAILABLE', 'JOB_INPUT_INVALID', 'JOB_NOT_FOUND', 'JOB_CONFLICT', 'JOB_NOT_READY', 'JOB_EXPIRED', 'JOB_QUOTA_EXCEEDED', 'JOB_PERMISSION_REQUIRED', 'JOB_CANCELLED'].includes(value.error) ? value.error : null,
      retryAt: typeof value.retryAt === 'string' && Number.isFinite(Date.parse(value.retryAt)) ? value.retryAt : null,
      ...(value.runtimeVersion === 2 ? { runtimeVersion: 2 as const, executions: Number.isSafeInteger(value.executions) && value.executions >= 0 ? value.executions : 0 } : {}),
      ...(typeof value.stage === 'string' && /^[a-z_]{1,40}$/.test(value.stage) ? { stage: value.stage } : {}),
      ...(parseJobDiagnostic(value.diagnostic) ? { diagnostic: parseJobDiagnostic(value.diagnostic) } : {}) };
  };
  return { mode: 'remote', capabilities: async () => parseCloudCapabilities(await request('/capabilities')), create: async input => snapshot(await request('', 'POST', input)),
    uploadInput: async (id, input) => { const upload = parseDocumentJobUpload(input); check();
      const body = await options.openInput(upload.localUri); check(); return snapshot(await request(segment(id) + '/input?fileId=' + encodeURIComponent(upload.fileId), 'PUT', body, true)); },
    submit: async id => snapshot(await request(segment(id) + '/submit', 'POST')),
    lookup: async id => { const value = await request('?clientRequestId=' + encodeURIComponent(id)); return value === null ? null : snapshot(value); },
    status: async id => snapshot(await request(segment(id))), cancel: async id => snapshot(await request(segment(id) + '/cancel', 'POST')),
    remove: async id => snapshot(await request(segment(id), 'DELETE')),
    result: async id => {
      const value = await request(segment(id) + '/result');
      const output = value?.output;
      const rag = output?.kind === 'rag-index' && typeof output.documentId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(output.documentId) &&
        Number.isSafeInteger(output.version) && output.version > 0 && Number.isSafeInteger(output.chunkCount) && output.chunkCount > 0 && output.chunkCount <= 100 &&
        Number.isSafeInteger(output.dimensions) && output.dimensions > 0 && output.dimensions <= 65_536 && typeof output.embeddingModel === 'string' &&
        output.embeddingModel.length > 0 && output.embeddingModel.length <= 256 && Number.isFinite(Date.parse(output.expiresAt)) && typeof output.reused === 'boolean';
      const text = output?.kind === 'extracted-text' && typeof output.text === 'string' && output.text.length <= 50_000;
      const calendar = validCalendarDocumentOutput(output);
      if (!value || value.mode !== 'remote' || value.version !== 1 || value.jobId !== id || !(rag || text || calendar) ||
        !Number.isSafeInteger(value.resultVersion) || value.resultVersion < 1 || !/^[a-f0-9]{64}$/.test(value.checksum) || !options.sha256 ||
        await options.sha256(calendar ? JSON.stringify(output) : rag ? JSON.stringify({ kind: output.kind, documentId: output.documentId, version: output.version, chunkCount: output.chunkCount,
          embeddingModel: output.embeddingModel, dimensions: output.dimensions, expiresAt: output.expiresAt, reused: output.reused }) : output.text) !== value.checksum) throw new DocumentJobError('JOB_UNAVAILABLE');
      check();
      return value as DocumentJobResult;
    },
  };
}
