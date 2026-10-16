import { DocumentJobError, parseDocumentJobManifest, parseDocumentJobUpload, type CloudJobAction, type DocumentJobManifest,
  type DocumentJobResult, type DocumentJobSnapshot, type DocumentJobState } from '../contracts';

type Entry = { owner: string; manifest: DocumentJobManifest; snapshot: DocumentJobSnapshot; uploads: Set<string>; result: DocumentJobResult | null };
/** Explicit in-memory contract fixture, not persistence, authorization, upload or AI implementation.
 * No network/filesystem/queue/provider access. Never bound by the production module. */
export function createDocumentJobsFixture(options: { currentSession(): string | null; now?: () => number }) {
  const entries = new Map<string, Entry>(), now = options.now || (() => Date.parse('2026-10-16T00:00:00Z'));
  let sequence = 0;
  const owner = () => { const value = options.currentSession(); if (!value) throw new DocumentJobError('JOB_PERMISSION_REQUIRED'); return value; };
  const change = (entry: Entry, state: DocumentJobState, extra: Partial<DocumentJobSnapshot> = {}) => {
    entry.snapshot = Object.freeze({ ...entry.snapshot, state, stateVersion: entry.snapshot.stateVersion + 1, ...extra });
  };
  const expire = (entry: Entry) => {
    if (!['expired', 'deleted'].includes(entry.snapshot.state) && now() >= Date.parse(entry.snapshot.expiresAt)) {
      change(entry, 'expired', { error: 'JOB_EXPIRED', progress: null }); entry.result = null; entry.uploads.clear();
    }
    return entry;
  };
  const get = (id: string) => {
    const session = owner(), entry = entries.get(id);
    if (!entry || entry.owner !== session) throw new DocumentJobError('JOB_NOT_FOUND');
    return expire(entry);
  };
  const active = (entry: Entry) => {
    if (entry.snapshot.state === 'expired') throw new DocumentJobError('JOB_EXPIRED');
    if (entry.snapshot.state === 'deleted') throw new DocumentJobError('JOB_NOT_FOUND');
  };
  const action: CloudJobAction = Object.freeze<CloudJobAction>({
    mode: 'fixture' as const,
    async create(input: unknown) {
      const session = owner(), manifest = parseDocumentJobManifest(input);
      const prior = [...entries.values()].find(entry => entry.owner === session && entry.manifest.clientRequestId === manifest.clientRequestId);
      if (prior) {
        if (JSON.stringify(prior.manifest) !== JSON.stringify(manifest)) throw new DocumentJobError('JOB_CONFLICT');
        return expire(prior).snapshot;
      }
      if (entries.size >= 64) throw new DocumentJobError('JOB_FIXTURE_LIMIT');
      const jobId = `fixture-job-${++sequence}`;
      const snapshot: DocumentJobSnapshot = Object.freeze({ version: 1, mode: 'fixture', jobId, clientRequestId: manifest.clientRequestId,
        state: 'uploading', stateVersion: 1, accepted: false, progress: null, deadline: new Date(now() + 1800000).toISOString(),
        expiresAt: new Date(now() + 3600000).toISOString(), error: null, retryAt: null });
      entries.set(jobId, { owner: session, manifest, snapshot, uploads: new Set(), result: null }); return snapshot;
    },
    async uploadInput(id, input) {
      const entry = get(id); active(entry); const upload = parseDocumentJobUpload(input);
      if (entry.snapshot.state !== 'uploading') throw new DocumentJobError('JOB_CONFLICT');
      const file = entry.manifest.files.find(item => item.fileId === upload.fileId);
      if (!file || file.sha256 !== upload.sha256 || file.byteLength !== upload.byteLength) throw new DocumentJobError('JOB_CONFLICT');
      // Records declared metadata only. It does not open the URI or attest bytes/hash correctness.
      entry.uploads.add(file.fileId); change(entry, 'uploading'); return entry.snapshot;
    },
    async submit(id) {
      const entry = get(id); active(entry);
      if (entry.snapshot.accepted) return entry.snapshot;
      if (entry.snapshot.state !== 'uploading' || entry.uploads.size !== entry.manifest.files.length) throw new DocumentJobError('JOB_NOT_READY');
      change(entry, 'queued', { accepted: true, progress: 0 }); return entry.snapshot;
    },
    async lookup(requestId) {
      const session = owner(), entry = [...entries.values()].find(item => item.owner === session && item.manifest.clientRequestId === requestId);
      return entry ? expire(entry).snapshot : null;
    },
    async status(id) { return get(id).snapshot; },
    async result(id) {
      const entry = get(id); active(entry);
      if (entry.snapshot.state !== 'succeeded' || !entry.result) throw new DocumentJobError('JOB_NOT_READY');
      return entry.result;
    },
    async cancel(id) {
      const entry = get(id); active(entry);
      if (['succeeded', 'failed', 'cancelled', 'cancel_requested'].includes(entry.snapshot.state)) return entry.snapshot;
      change(entry, entry.snapshot.state === 'processing' ? 'cancel_requested' : 'cancelled', { progress: null }); return entry.snapshot;
    },
    async remove(id) {
      const entry = get(id);
      if (entry.snapshot.state !== 'deleted') change(entry, 'deleted', { progress: null });
      entry.result = null; entry.uploads.clear(); return entry.snapshot;
    },
  });
  return { action,
    /** Test control, deliberately not part of CloudJobAction. Only extract-text has a sample result. */
    advance(id: string, step: 'start' | 'succeed' | 'fail' | 'ack-cancel'): DocumentJobSnapshot {
      const entry = get(id); active(entry);
      if (['succeeded', 'failed', 'cancelled'].includes(entry.snapshot.state)) throw new DocumentJobError('JOB_CONFLICT');
      if (step === 'ack-cancel' && entry.snapshot.state === 'cancel_requested') {
        change(entry, 'cancelled', { progress: null }); return entry.snapshot;
      }
      if (now() >= Date.parse(entry.snapshot.deadline)) { change(entry, 'failed', { error: 'JOB_EXPIRED', progress: null }); return entry.snapshot; }
      if (step === 'start' && entry.snapshot.state === 'queued') change(entry, 'processing', { progress: 0 });
      else if (['succeed', 'fail'].includes(step) && entry.snapshot.state === 'processing') {
        if (step === 'fail' || entry.manifest.purpose !== 'extract-text') change(entry, 'failed', { error: 'JOB_UNAVAILABLE', progress: null });
        else {
          // SHA-256 of empty text, not a checksum proof for any real document.
          entry.result = Object.freeze({ version: 1, mode: 'fixture', jobId: id, resultVersion: 1,
            checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', output: Object.freeze({ kind: 'extracted-text', text: '' }) });
          change(entry, 'succeeded', { progress: 1 });
        }
      } else throw new DocumentJobError('JOB_CONFLICT');
      return entry.snapshot;
    },
  };
}
