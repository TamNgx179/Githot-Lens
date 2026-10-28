export const JOB_HANDLER_VERSION = 1 as const;
export type DocumentHandlerKind = 'document.process' | 'rag.index';
export type JobCompleted = Readonly<{ ownerId: string; jobId: string; resultVersion: number }>;
/** Real implementation must persist/dedupe this metadata after result commit (outbox), never EventEmitter-only.
 * The contract registry does NOT invoke this port or claim durable delivery. */
export interface JobCompletedPort { enqueueAfterCommit(event: JobCompleted): Promise<void> }
export type JobExecutionContext = Readonly<{
  version: 1; ownerId: string; jobId: string; generation: number; lease: string; deadline: number;
  inputFingerprint: string; signal: AbortSignal;
  /** Worker must check owner, generation, lease, cancel/deadline in the durable store. */
  assertCurrent(): Promise<void>;
  checkpoint(value: unknown): Promise<void>;
  purpose?: 'extract-text' | 'calendar-draft' | 'rag-index';
  referenceTime?: string; timezone?: string;
  resumeCheckpoint?: unknown;
  progress?(stage: string, fraction: number): Promise<void>;
  /** Durable call reservation; absent in old test/feature handlers, mandatory for new provider handler runtime. */
  beforeProvider?(): Promise<void>;
}>;
export type JobCleanupContext = Readonly<Pick<JobExecutionContext, 'version' | 'ownerId' | 'jobId' | 'generation' | 'lease' | 'assertCurrent'>>;
export type CommittedJobReceipt = Readonly<{
  committed: true; ownerId: string; jobId: string; generation: number; lease: string; resultVersion: number;
}>;
export interface DocumentJobHandler<Input = unknown, Result = unknown> {
  readonly kind: DocumentHandlerKind;
  readonly version: 1;
  parse(input: unknown): Input;
  run(input: Input, context: JobExecutionContext): Promise<Result>;
  parseResult(result: unknown): Result;
  /** Cleanup has its own durable ownership/lease check, and may run after cancellation/expiry. */
  cleanup(context: JobCleanupContext): Promise<void>;
}
export class JobHandlerError extends Error {
  constructor(readonly code: 'JOB_HANDLER_INVALID' | 'JOB_HANDLER_DUPLICATE' | 'JOB_HANDLER_UNAVAILABLE' | 'JOB_CONTEXT_INVALID' |
    'JOB_CANCELLED' | 'JOB_DEADLINE_EXCEEDED' | 'JOB_COMPLETION_INVALID') { super(code); }
}
export async function assertJobIdentity(context: JobCleanupContext): Promise<void> {
  if (!context || context.version !== 1 || typeof context.ownerId !== 'string' || !context.ownerId || context.ownerId.length > 128 ||
    typeof context.jobId !== 'string' || !context.jobId || context.jobId.length > 128 || !Number.isSafeInteger(context.generation) || context.generation < 1 ||
    typeof context.lease !== 'string' || !context.lease || context.lease.length > 128 || typeof context.assertCurrent !== 'function')
    throw new JobHandlerError('JOB_CONTEXT_INVALID');
  await context.assertCurrent();
}
export async function assertJobContext(context: JobExecutionContext): Promise<void> {
  await assertJobIdentity(context);
  if (typeof context.inputFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(context.inputFingerprint) || !Number.isFinite(context.deadline) || !context.signal ||
    typeof context.signal.aborted !== 'boolean' || typeof context.checkpoint !== 'function') throw new JobHandlerError('JOB_CONTEXT_INVALID');
  if (context.signal.aborted) throw new JobHandlerError('JOB_CANCELLED');
  if (context.deadline <= Date.now()) throw new JobHandlerError('JOB_DEADLINE_EXCEEDED');
  await context.assertCurrent();
  if (context.signal.aborted) throw new JobHandlerError('JOB_CANCELLED');
  if (context.deadline <= Date.now()) throw new JobHandlerError('JOB_DEADLINE_EXCEEDED');
}
/** Projection of a trusted server-side commit receipt, NOT a receipt validator for client input.
 * A caller cannot manufacture durable commit proof by sending committed=true to an API. */
export async function jobCompletedFromReceipt(context: JobExecutionContext, receipt: CommittedJobReceipt): Promise<JobCompleted> {
  await assertJobContext(context);
  if (!receipt || receipt.committed !== true || receipt.ownerId !== context.ownerId || receipt.jobId !== context.jobId ||
    receipt.generation !== context.generation || receipt.lease !== context.lease || !Number.isSafeInteger(receipt.resultVersion) || receipt.resultVersion < 1)
    throw new JobHandlerError('JOB_COMPLETION_INVALID');
  return Object.freeze({ ownerId: receipt.ownerId, jobId: receipt.jobId, resultVersion: receipt.resultVersion });
}
