import { DocumentJobError, parseDocumentJobUpload, type CloudJobAction, type DocumentJobSnapshot, type DocumentJobResult } from './contracts';

type Response = { ok: boolean; status: number; json(): Promise<unknown> };
export type CloudFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: unknown; signal: AbortSignal }) => Promise<Response>;
export function createCloudJobApi(options: { baseUrl: string; current(): boolean; token(): Promise<string | null>;
  fetch: CloudFetch; openInput(uri: string): Promise<unknown>; sha256?(text: string): Promise<string>; allowHttp?: boolean }): CloudJobAction & { capabilities(): Promise<{ available: boolean; mediaTypes: string[] }> } {
  const url = new URL(options.baseUrl);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && options.allowHttp)) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_API_URL');
  const base = options.baseUrl.replace(/\/$/, '') + '/v1/document-jobs';
  const check = () => { if (!options.current()) throw new DocumentJobError('JOB_PERMISSION_REQUIRED'); };
  const request = async (path: string, method = 'GET', input?: unknown, binary = false): Promise<any> => {
    check(); const token = await options.token(); check();
    if (!token) throw new DocumentJobError('JOB_PERMISSION_REQUIRED');
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15_000);
    try {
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
    } finally { clearTimeout(timer); }
  };
  const segment = (id: string) => { if (!/^[a-f0-9-]{36}$/i.test(id)) throw new DocumentJobError('JOB_INPUT_INVALID'); return '/' + id; };
  const snapshot = (value: any): DocumentJobSnapshot => {
    if (!value || value.version !== 1 || value.mode !== 'remote' || !/^[a-f0-9-]{36}$/i.test(value.jobId) ||
      !['uploading', 'waiting_handler', 'dispatch_pending', 'queued', 'processing', 'succeeded', 'failed', 'cancel_requested', 'cancelled', 'deletion_pending', 'deleted', 'expired'].includes(value.state) ||
      !Number.isSafeInteger(value.stateVersion) || value.stateVersion < 1 || typeof value.accepted !== 'boolean' ||
      !Number.isFinite(Date.parse(value.deadline)) || !Number.isFinite(Date.parse(value.expiresAt))) throw new DocumentJobError('JOB_UNAVAILABLE');
    return value;
  };
  return { mode: 'remote', capabilities: () => request('/capabilities'), create: async input => snapshot(await request('', 'POST', input)),
    uploadInput: async (id, input) => { const upload = parseDocumentJobUpload(input); check();
      const body = await options.openInput(upload.localUri); check(); return snapshot(await request(segment(id) + '/input?fileId=' + encodeURIComponent(upload.fileId), 'PUT', body, true)); },
    submit: async id => snapshot(await request(segment(id) + '/submit', 'POST')),
    lookup: async id => { const value = await request('?clientRequestId=' + encodeURIComponent(id)); return value === null ? null : snapshot(value); },
    status: async id => snapshot(await request(segment(id))), cancel: async id => snapshot(await request(segment(id) + '/cancel', 'POST')),
    remove: async id => snapshot(await request(segment(id), 'DELETE')),
    result: async id => {
      const value = await request(segment(id) + '/result');
      if (!value || value.mode !== 'remote' || value.version !== 1 || value.jobId !== id || value.output?.kind !== 'extracted-text' ||
        typeof value.output.text !== 'string' || value.output.text.length > 50_000 || !Number.isSafeInteger(value.resultVersion) || value.resultVersion < 1 ||
        !/^[a-f0-9]{64}$/.test(value.checksum) || !options.sha256 || await options.sha256(value.output.text) !== value.checksum) throw new DocumentJobError('JOB_UNAVAILABLE');
      check();
      return value as DocumentJobResult;
    },
  };
}
