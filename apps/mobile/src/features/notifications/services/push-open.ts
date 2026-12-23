/**
 * Push payloads are metadata only (BR-19): `{ kind: 'job-ready', jobId }` or `{ kind: 'zalo-draft', draftId, count }`.
 * A payload is never authorization. Opening it may only focus a job this session already holds locally, or a
 * draft found in this account's own list, after refetching through the authenticated API, which checks the
 * owner again. It never reads a document or writes a calendar by itself.
 */
export type PushOpenTarget = { kind: 'job-ready'; jobId: string } | { kind: 'zalo-draft'; draftId: string; single: boolean };
const JOB_ID = /^[a-zA-Z0-9-]{1,80}$/;

export function parsePushOpen(data: unknown): PushOpenTarget | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as { kind?: unknown; jobId?: unknown; draftId?: unknown; count?: unknown };
  if (value.kind === 'zalo-draft') return typeof value.draftId === 'string' && /^[a-f0-9]{32}$/.test(value.draftId)
    ? { kind: 'zalo-draft', draftId: value.draftId, single: value.count === '1' } : null;
  return value.kind === 'job-ready' && typeof value.jobId === 'string' && JOB_ID.test(value.jobId) ? { kind: 'job-ready', jobId: value.jobId } : null;
}

export type PushOpenPorts = {
  /** User tapped a notification: focus its job or draft (navigation + refetch). */
  open(target: PushOpenTarget): void;
  /** Foreground delivery: tell the user without stealing navigation. */
  ready(target: PushOpenTarget): void;
  /** Anything else: the existing generic "check Documents" notice. */
  generic(): void;
};

/**
 * Deduplicates the same tap reported by both `getLastNotificationResponseAsync` (cold start) and the
 * response listener, and refuses to act after the session changed.
 */
export class PushOpenRouter {
  private readonly handled: string[] = [];
  private readonly announced: string[] = [];
  constructor(private readonly ports: PushOpenPorts, private readonly current: () => boolean = () => true) {}
  response(identifier: string, data: unknown) {
    if (!identifier || this.handled.includes(identifier)) return;
    this.handled.push(identifier);
    if (this.handled.length > 50) this.handled.shift();
    if (!this.current()) return;
    const target = parsePushOpen(data);
    if (target) this.ports.open(target); else this.ports.generic();
  }
  received(data: unknown) {
    if (!this.current()) return;
    const target = parsePushOpen(data);
    if (!target) { this.ports.generic(); return; }
    // The same item can arrive twice (server retry, token rotation): announce it once per session.
    const id = target.kind === 'job-ready' ? target.jobId : target.draftId;
    if (this.announced.includes(id)) return;
    this.announced.push(id);
    if (this.announced.length > 50) this.announced.shift();
    this.ports.ready(target);
  }
}

/** Finds the local cloud reference for a pushed jobId; null when this session does not hold it. */
export function findPushedJob<T extends { deleteRequested: boolean; snapshot: { jobId: string } | null }>(refs: readonly T[], jobId: string): T | null {
  return refs.find(ref => !ref.deleteRequested && ref.snapshot?.jobId === jobId) ?? null;
}
