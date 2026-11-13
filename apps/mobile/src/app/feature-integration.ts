import type { CloudFetch } from '../features/document-jobs/cloud-job-api';
import { DocumentJobError, type DocumentJobManifest, type DocumentPurpose } from '../features/document-jobs/contracts';
import type { CloudJobRuntime } from '../features/document-jobs/cloud-job-runtime';
import type { RagIndexClient } from '../features/documents/services/rag-index-service';
import { appTimezone } from '../shared/preferences/timezone';

export type FeatureCapabilities = { version: 1; chat: boolean; privateChat: boolean; ragIndex: boolean; ragAnswer: boolean; calendarDraft?: boolean;
  provider: { id: string; model: string; blocked: boolean } | null; disclosureVersion: string };

/** Token acquisition alone may refresh auth. Mutations are never passed to authorized(), hence never replayed. */
export function featureRequests(options: { baseUrl: string; token(): Promise<string | null>; current(): boolean; fetch: CloudFetch; allowHttp: boolean }) {
  const url = new URL(options.baseUrl);
  if ((url.protocol !== 'https:' && !(options.allowHttp && url.protocol === 'http:')) || url.pathname !== '/' || url.username || url.password || url.search || url.hash) throw new Error('INVALID_API_URL');
  return async (path: string, method = 'GET', signal?: AbortSignal): Promise<any> => {
    const check = () => { if (!options.current() || signal?.aborted) throw new Error('SESSION_CHANGED'); };
    check(); const token = await options.token(); check();
    if (!token) throw new Error('AUTH_REQUIRED');
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 15_000);
    try {
      const response = await options.fetch(options.baseUrl.replace(/\/$/, '') + '/v1/' + path, {
        method, headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
      });
      check(); const body = await response.json(); check();
      if (!response.ok) throw new Error('FEATURE_UNAVAILABLE');
      return body;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  };
}

/** Typed capability checks fail closed; a successful HTTP status is not eligibility. */
export function parseFeatureCapabilities(value: any): FeatureCapabilities {
  if (value?.version !== 1 || !['chat', 'privateChat', 'ragIndex', 'ragAnswer'].every(key => typeof value[key] === 'boolean') ||
    typeof value.disclosureVersion !== 'string' || (value.provider !== null && (typeof value.provider?.id !== 'string' || typeof value.provider?.model !== 'string' || typeof value.provider?.blocked !== 'boolean'))) throw new Error('FEATURE_UNAVAILABLE');
  return value;
}

export type TextUploadPorts = { runtime: CloudJobRuntime; current(): boolean; id(): string; sha256(text: string): Promise<string>;
  assertPurpose(purpose: DocumentPurpose): Promise<void>;
  writeText(name: string, text: string): Promise<string>; deleteFile(uri: string): Promise<void> };
/** Shared exact-byte uploader, including bounded JSON envelope overhead for RAG. */
export function createTextJobUploader(ports: TextUploadPorts) {
  let busy = false;
  return async (text: string, purpose: DocumentPurpose, consentVersion: string, signal?: AbortSignal,
    source?: { documentId: string; version: number }, expectedTimezone?: string) => {
    const timezone = expectedTimezone ?? appTimezone();
    const check = () => {
      if (!ports.current() || signal?.aborted) throw new DocumentJobError('JOB_CANCELLED');
      if (purpose === 'calendar-draft' && appTimezone() !== timezone) throw new Error('CALENDAR_TIMEZONE_CHANGED');
    };
    if (busy) throw new DocumentJobError('JOB_CONFLICT');
    busy = true;
    try {
      check(); await ports.assertPurpose(purpose); check();
      const byteLength = new TextEncoder().encode(text).length;
      if (!text.trim() || byteLength > 2 * 1024 * 1024 || purpose === 'extract-text' && text.length > 50_000) throw new DocumentJobError('JOB_INPUT_INVALID');
      const sha256 = await ports.sha256(text); check();
      const existing = (await ports.runtime.list()).find(ref => !ref.deleteRequested && ref.manifest.timezone === timezone && ref.manifest.purpose === purpose &&
        (purpose !== 'calendar-draft' || !ref.snapshot || ['uploading', 'waiting_handler', 'dispatch_pending', 'queued', 'processing'].includes(ref.snapshot.state)) &&
        ref.manifest.consentVersion === consentVersion && ref.manifest.files.length === 1 && ref.manifest.files[0].sha256 === sha256);
      const unsigned = { version: 1 as const, clientRequestId: ports.id(), purpose, consentVersion, confirmed: true as const,
        referenceTime: new Date().toISOString(), timezone,
        files: [{ fileId: ports.id(), mediaType: 'text/plain' as const, byteLength, sha256 }] };
      const manifest: DocumentJobManifest = existing?.manifest ?? { ...unsigned, fingerprint: await ports.sha256(JSON.stringify(unsigned)) };
      check(); await ports.assertPurpose(purpose); check();
      let snapshot = await ports.runtime.create(manifest, source); check();
      if (snapshot.state === 'uploading') {
        const uri = await ports.writeText(manifest.files[0].fileId + '.txt', text);
        try {
          const { fileId, byteLength, sha256 } = manifest.files[0];
          check(); await ports.assertPurpose(purpose); check();
          await ports.runtime.record(await ports.runtime.action.uploadInput(snapshot.jobId, { fileId, byteLength, sha256, localUri: uri }));
          check(); await ports.assertPurpose(purpose); check();
          snapshot = await ports.runtime.record(await ports.runtime.action.submit(snapshot.jobId)); check();
        } finally { await ports.deleteFile(uri).catch(() => undefined); }
      }
      return snapshot;
    } finally { busy = false; }
  };
}

export function createRagJobClient(options: { upload: ReturnType<typeof createTextJobUploader>;
  request: ReturnType<typeof featureRequests>; runtime: CloudJobRuntime; capabilities(): Promise<FeatureCapabilities> }): RagIndexClient {
  const pending = new Map<string, { jobId: string; requestId: string }>();
  return {
    submit: async (batch, signal) => {
      if (!(await options.capabilities()).ragIndex || signal.aborted) throw new Error('RAG_UNAVAILABLE');
      const snapshot = await options.upload(JSON.stringify(batch), 'rag-index', 'rag-demo-v1', signal, { documentId: batch.documentId, version: batch.version });
      pending.set(`${batch.documentId}:${batch.version}`, { jobId: snapshot.jobId, requestId: snapshot.clientRequestId });
      if (['failed', 'cancelled', 'expired', 'deleted', 'deletion_pending'].includes(snapshot.state)) throw new Error('RAG_INDEX_FAILED');
      // A job receipt, even succeeded, is not proof the exact index still exists.
      return { status: 'indexing' };
    },
    status: async (ref, signal) => {
      const jobRef = pending.get(`${ref.documentId}:${ref.version}`);
      if (jobRef) {
        const job = await options.runtime.action.status(jobRef.jobId);
        if (signal.aborted) throw new Error('CANCELLED');
        if (['failed', 'cancelled', 'expired', 'deleted', 'deletion_pending'].includes(job.state)) return { status: 'failed', errorCode: job.error ?? 'RAG_INDEX_FAILED' };
        if (job.state !== 'succeeded') return { status: 'indexing' };
      }
      const value = await options.request(`rag/indexes/${encodeURIComponent(ref.documentId)}?version=${ref.version}`, 'GET', signal);
      if (value?.status === 'missing') return { status: 'missing' };
      if (value?.status !== 'ready' || !Number.isFinite(Date.parse(value.expiresAt))) throw new Error('RAG_STATUS_INVALID');
      return { status: 'ready', expiresAt: Date.parse(value.expiresAt) };
    },
    remove: async (ref, signal) => {
      // Source metadata is persisted before create, including a lost create/submit receipt or app restart.
      const jobs = (await options.runtime.list()).filter(job => job.manifest.purpose === 'rag-index' && job.source?.documentId === ref.documentId);
      for (const job of jobs) {
        if (signal.aborted) throw new Error('CANCELLED');
        // Fence a pending writer before removing its derived index; deletion must not race recreation.
        const snapshot = await options.runtime.remove(job.requestId);
        if (snapshot?.state !== 'deleted') throw new Error('RAG_DELETE_PENDING');
      }
      for (const key of pending.keys()) if (key.startsWith(ref.documentId + ':')) pending.delete(key);
      const value = await options.request(`rag/indexes/${encodeURIComponent(ref.documentId)}`, 'DELETE', signal);
      if (value?.deleted !== true) throw new Error('RAG_DELETE_PENDING');
    },
  };
}
