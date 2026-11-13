import { DocumentJobError, parseDocumentJobManifest, type CloudJobAction, type DocumentJobManifest, type DocumentJobSnapshot } from './contracts';
export type CloudReference = { requestId: string; manifest: DocumentJobManifest; snapshot: DocumentJobSnapshot | null; deleteRequested: boolean;
  source?: { documentId: string; version: number } };
export interface CloudReferences { list(): Promise<CloudReference[]>; put(value: CloudReference): Promise<void>; remove(requestId: string): Promise<void> }
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'deleted', 'expired']);
/** Foreground integration, never a background consumer or an automatic upload/retry loop. */
export class CloudJobRuntime {
  private reads = new Map<string, Promise<DocumentJobSnapshot | null>>();
  private writes: Promise<unknown> = Promise.resolve();
  constructor(readonly action: CloudJobAction, private readonly refs: CloudReferences,
    private readonly current: () => boolean, private readonly foreground: () => boolean) {}
  private check() { if (!this.current()) throw new DocumentJobError('JOB_PERMISSION_REQUIRED'); }
  async list() { this.check(); const refs = await this.refs.list(); this.check(); return refs; }
  private write<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation, operation);
    this.writes = result.catch(() => undefined); return result;
  }
  private apply(requestId: string, snapshot: DocumentJobSnapshot): Promise<DocumentJobSnapshot> {
    return this.write(async () => {
      this.check(); const latest = (await this.list()).find(item => item.requestId === requestId);
      if (!latest || snapshot.clientRequestId !== requestId || latest.snapshot && latest.snapshot.jobId !== snapshot.jobId)
        throw new DocumentJobError('JOB_CONFLICT');
      if (latest.snapshot && latest.snapshot.stateVersion > snapshot.stateVersion) return latest.snapshot;
      if (snapshot.state === 'deleted') await this.refs.remove(requestId);
      else await this.refs.put({ ...latest, snapshot });
      this.check(); return snapshot;
    });
  }
  /** Receipts from the shared uploader must update the same durable status list. */
  async record(snapshot: DocumentJobSnapshot) {
    const ref = (await this.list()).find(item => item.requestId === snapshot.clientRequestId);
    if (!ref || ref.deleteRequested || ref.snapshot && ref.snapshot.jobId !== snapshot.jobId) throw new DocumentJobError('JOB_CONFLICT');
    return this.apply(ref.requestId, snapshot);
  }
  async create(input: unknown, source?: CloudReference['source']) {
    this.check(); const manifest = parseDocumentJobManifest(input);
    const existing = (await this.list()).find(ref => ref.requestId === manifest.clientRequestId);
    if (existing && existing.manifest.fingerprint !== manifest.fingerprint) throw new DocumentJobError('JOB_CONFLICT');
    if (existing?.deleteRequested) throw new DocumentJobError('JOB_CONFLICT');
    const ref: CloudReference = existing ?? { requestId: manifest.clientRequestId, manifest, snapshot: null, deleteRequested: false, ...(source ? { source: { ...source } } : {}) };
    await this.refs.put(ref); this.check();
    // Unknown response: lookup first on an explicit subsequent attempt; never invent a new requestId.
    if (existing) {
      const found = await this.action.lookup(ref.requestId); this.check();
      if (found) return this.apply(ref.requestId, found);
    }
    const snapshot = await this.action.create(manifest); this.check();
    return this.apply(ref.requestId, snapshot);
  }
  async refresh(ref: CloudReference, force = false): Promise<DocumentJobSnapshot | null> {
    this.check(); if (!this.foreground()) return ref.snapshot;
    const latest = (await this.list()).find(item => item.requestId === ref.requestId);
    if (!latest) return null;
    if (latest.snapshot && terminal.has(latest.snapshot.state) && !latest.deleteRequested && !force) return latest.snapshot;
    const key = ref.requestId;
    if (!this.reads.has(key)) {
      const operation = (async () => {
        const snapshot = !latest.snapshot ? await this.action.lookup(key) : latest.deleteRequested
          ? await this.action.remove(latest.snapshot.jobId) : await this.action.status(latest.snapshot.jobId);
        this.check();
        return snapshot ? this.apply(key, snapshot) : null;
      })();
      this.reads.set(key, operation);
      void operation.finally(() => this.reads.delete(key)).catch(() => undefined);
    }
    return this.reads.get(key)!;
  }
  async remove(requestId: string) {
    const ref = (await this.list()).find(ref => ref.requestId === requestId);
    if (!ref) throw new DocumentJobError('JOB_NOT_FOUND');
    await this.write(async () => {
      this.check(); const latest = (await this.list()).find(item => item.requestId === requestId);
      if (!latest) throw new DocumentJobError('JOB_NOT_FOUND');
      await this.refs.put({ ...latest, deleteRequested: true }); this.check();
    });
    await this.reads.get(requestId)?.catch(() => undefined);
    // Offline errors leave the durable intent. Never claim remote cleanup from local removal.
    return this.refresh({ ...ref, deleteRequested: true });
  }
}
