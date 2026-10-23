import { DocumentJobError, parseDocumentJobManifest, type CloudJobAction, type DocumentJobManifest, type DocumentJobSnapshot } from './contracts';
export type CloudReference = { requestId: string; manifest: DocumentJobManifest; snapshot: DocumentJobSnapshot | null; deleteRequested: boolean;
  source?: { documentId: string; version: number } };
export interface CloudReferences { list(): Promise<CloudReference[]>; put(value: CloudReference): Promise<void>; remove(requestId: string): Promise<void> }
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'deleted', 'expired']);
/** Foreground integration, never a background consumer or an automatic upload/retry loop. */
export class CloudJobRuntime {
  private reads = new Map<string, Promise<DocumentJobSnapshot>>();
  constructor(readonly action: CloudJobAction, private readonly refs: CloudReferences,
    private readonly current: () => boolean, private readonly foreground: () => boolean) {}
  private check() { if (!this.current()) throw new DocumentJobError('JOB_PERMISSION_REQUIRED'); }
  async list() { this.check(); const refs = await this.refs.list(); this.check(); return refs; }
  /** Receipts from the shared uploader must update the same durable status list. */
  async record(snapshot: DocumentJobSnapshot) {
    const ref = (await this.list()).find(item => item.requestId === snapshot.clientRequestId);
    if (!ref || ref.deleteRequested || ref.snapshot && ref.snapshot.jobId !== snapshot.jobId) throw new DocumentJobError('JOB_CONFLICT');
    if (!ref.snapshot || snapshot.stateVersion >= ref.snapshot.stateVersion) await this.refs.put({ ...ref, snapshot });
    this.check();
    return snapshot;
  }
  async create(input: unknown, source?: CloudReference['source']) {
    this.check(); const manifest = parseDocumentJobManifest(input);
    const existing = (await this.list()).find(ref => ref.requestId === manifest.clientRequestId);
    if (existing && existing.manifest.fingerprint !== manifest.fingerprint) throw new DocumentJobError('JOB_CONFLICT');
    const ref: CloudReference = existing ?? { requestId: manifest.clientRequestId, manifest, snapshot: null, deleteRequested: false, ...(source ? { source: { ...source } } : {}) };
    await this.refs.put(ref); this.check();
    // Unknown response: lookup first on an explicit subsequent attempt; never invent a new requestId.
    if (existing) {
      const found = await this.action.lookup(ref.requestId); this.check();
      if (found) { await this.refs.put({ ...ref, snapshot: found }); return found; }
    }
    const snapshot = await this.action.create(manifest); this.check();
    await this.refs.put({ ...ref, snapshot }); return snapshot;
  }
  async refresh(ref: CloudReference): Promise<DocumentJobSnapshot | null> {
    this.check(); if (!this.foreground()) return ref.snapshot;
    if (ref.snapshot && terminal.has(ref.snapshot.state) && !ref.deleteRequested) return ref.snapshot;
    if (!ref.snapshot) {
      const found = await this.action.lookup(ref.requestId); this.check();
      if (found) await this.refs.put({ ...ref, snapshot: found });
      return found;
    }
    const id = ref.snapshot.jobId;
    if (!this.reads.has(id)) {
      const operation = (async () => {
        const snapshot = ref.deleteRequested ? await this.action.remove(id) : await this.action.status(id);
        this.check();
        if (snapshot.jobId !== id || snapshot.clientRequestId !== ref.requestId) throw new DocumentJobError('JOB_CONFLICT');
        if (snapshot.state === 'deleted') await this.refs.remove(ref.requestId);
        else await this.refs.put({ ...ref, snapshot });
        return snapshot;
      })();
      this.reads.set(id, operation);
      void operation.finally(() => this.reads.delete(id)).catch(() => undefined);
    }
    return this.reads.get(id)!;
  }
  async remove(requestId: string) {
    const ref = (await this.list()).find(ref => ref.requestId === requestId);
    if (!ref) throw new DocumentJobError('JOB_NOT_FOUND');
    const next = { ...ref, deleteRequested: true }; await this.refs.put(next);
    // Offline errors leave the durable intent. Never claim remote cleanup from local removal.
    return this.refresh(next);
  }
}
