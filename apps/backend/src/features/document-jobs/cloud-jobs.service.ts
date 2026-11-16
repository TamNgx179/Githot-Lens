import { HttpException, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import type { Queue } from 'bullmq';
import { DocumentJobHandlerRegistry } from './job-handler.registry.js';
import type { DocumentHandlerKind, JobExecutionContext } from './job-handler.contracts.js';
import { JOB_LIMITS, jobError, parseJobManifest, type JobManifest } from './cloud-job.contract.js';
import { parseRagIndexInput, parseRagIndexResult, type RagIndexResult } from '../rag/rag-index.handler.js';
import { validateChunkBatch } from '../rag/rag-index.js';
import { AiProviderError } from '../ai/ai-provider.error.js';
import { JobFailureError, jobDiagnostic, publicJobDiagnostic, type JobDiagnostic, type JobFailurePhase } from './job-diagnostic.js';
import { bindCalendarCandidates, parseCalendarDocumentInput, parseCalendarDocumentResult, type CalendarDocumentResult } from './calendar-document.handler.js';
import { CloudAvailability } from './cloud-availability.service.js';

type State = 'uploading' | 'waiting_handler' | 'dispatch_pending' | 'queued' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'deletion_pending' | 'deleted' | 'expired';
export interface CloudJob {
  _id: string; ownerId: string; manifest: JobManifest; kind: DocumentHandlerKind; state: State; accepted: boolean;
  generation: number; stateVersion: number; createdAt: Date; deadline: Date; expiresAt: Date; purgeAt: Date;
  inputs: Record<string, string>; uploads: Record<string, { token: string; until: Date; blobId: string }>;
  lease?: string; leaseUntil?: Date; outbox?: boolean; dispatchAt?: Date; progress?: number;
  result?: { kind: 'extracted-text'; text: string } | RagIndexResult | CalendarDocumentResult; checksum?: string; error?: string; checkpoint?: unknown;
  runtimeVersion?: 2; executions?: number; dispatches?: number; stage?: string; providerStarted?: boolean; diagnostic?: JobDiagnostic;
  quotaDay: string; reserved: boolean;
  cleanupPending?: boolean;
  cleanupAttemptAt?: Date;
  /** Only explicit true proves no derived handler artifacts exist; absent legacy values are conservative. */
  executionNeverStarted?: true;
}
type Quota = { _id: string; day: string; used: number; pending: string | null };
const DAY = 86400_000;
const TEXT_BYTES = 2 * 1024 * 1024, TEXT_CHARS = 50_000;
const terminal: State[] = ['succeeded', 'failed', 'cancelled', 'deleted', 'expired'];
/** Durable admission and outbox. GridFS uses the existing persistent Mongo volume, never Redis payloads. */
@Injectable()
export class CloudJobsService implements OnModuleInit {
  readonly jobs: mongo.Collection<CloudJob>;
  readonly quotas: mongo.Collection<Quota>;
  readonly bucket: mongo.GridFSBucket;
  private dispatching = false;
  /** Watchdog must replace a process with a handler ignoring cancellation. */
  poisoned = false;
  constructor(@InjectConnection() readonly connection: Connection, readonly handlers: DocumentJobHandlerRegistry,
    @Optional() readonly availability?: CloudAvailability) {
    this.jobs = connection.db!.collection<CloudJob>('document_jobs');
    this.quotas = connection.db!.collection<Quota>('document_job_quotas');
    this.bucket = new mongo.GridFSBucket(connection.db!, { bucketName: 'document_inputs', chunkSizeBytes: 64 * 1024 });
  }
  async onModuleInit() {
    await this.jobs.createIndex({ ownerId: 1, 'manifest.clientRequestId': 1 }, { unique: true });
    await this.jobs.createIndex({ outbox: 1, dispatchAt: 1, createdAt: 1 });
    await this.jobs.createIndex({ state: 1, expiresAt: 1 });
    // Physical payload cleanup runs before minimal tombstone metadata may expire.
    await this.jobs.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await this.connection.db!.collection('document_job_completions').createIndex({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 });
  }
  async capabilities() {
    const purposeSupport = this.availability ? await this.availability.read() : null;
    return { version: 1, kinds: this.handlers.kinds(), mediaTypes: ['text/plain'], intakeAvailable: true,
      purposes: ['extract-text', ...(this.calendarDraftEnabled() ? ['calendar-draft'] : []), ...(process.env.LENS_RAG_INDEX_ENABLED === 'true' ? ['rag-index'] : [])], calendarDraft: this.calendarDraftEnabled(), resultKinds: ['extracted-text', 'rag-index', ...(this.calendarDraftEnabled() ? ['calendar-drafts'] : [])], limits: { ...JOB_LIMITS, textFileBytes: TEXT_BYTES, textCharacters: TEXT_CHARS, ragEnvelopeBytes: TEXT_BYTES, waitingMs: 900_000 },
      // Raw media cloud inspection/real processors belong to the next delivery; refuse before upload.
      purposeSupport,
      available: !!purposeSupport && Object.values(purposeSupport).some(purpose => purpose.available) };
  }
  private async assertAvailable(purpose: JobManifest['purpose']) {
    if (!this.availability) return jobError('JOB_UNAVAILABLE', 503);
    await this.availability.assert(purpose);
  }
  private calendarDraftEnabled() { return process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true' && ['gemini', 'codex', 'groq'].includes(process.env.AI_PROVIDER ?? ''); }
  private snapshot(job: CloudJob) {
    const diagnostic = ['failed', 'dispatch_pending'].includes(job.state) ? publicJobDiagnostic(job.diagnostic) : undefined;
    return { version: 1, mode: 'remote', jobId: job._id, clientRequestId: job.manifest.clientRequestId, state: job.state,
      stateVersion: job.stateVersion, accepted: job.accepted, progress: job.progress ?? null,
      deadline: job.deadline.toISOString(), expiresAt: job.expiresAt.toISOString(), error: job.error ?? null,
      retryAt: job.state === 'dispatch_pending' && job.dispatchAt ? job.dispatchAt.toISOString() : null,
      ...(diagnostic ? { diagnostic } : {}),
      ...(job.runtimeVersion ? { runtimeVersion: job.runtimeVersion, executions: job.executions ?? 0, stage: job.stage ?? job.state } : {}) };
  }
  private async owned(ownerId: string, id: string, allowExpired = false) {
    const job = await this.jobs.findOne({ _id: id, ownerId });
    if (!job) return jobError('JOB_NOT_FOUND', 404);
    if (!allowExpired && (job.expiresAt <= new Date() || job.state === 'expired' ||
      !terminal.includes(job.state) && job.state !== 'deletion_pending' && job.deadline <= new Date())) return jobError('JOB_EXPIRED', 410);
    return job;
  }
  async status(ownerId: string, id: string) { return this.snapshot(await this.owned(ownerId, id)); }
  async lookup(ownerId: string, requestId: string) {
    if (!/^[a-f0-9-]{36}$/i.test(requestId)) return jobError('JOB_INPUT_INVALID');
    const job = await this.jobs.findOne({ ownerId, 'manifest.clientRequestId': requestId });
    return job ? this.status(ownerId, job._id) : null;
  }
  async create(ownerId: string, input: unknown) {
    const manifest = parseJobManifest(input);
    const existing = await this.jobs.findOne({ ownerId, 'manifest.clientRequestId': manifest.clientRequestId });
    if (existing) {
      if (existing.manifest.fingerprint !== manifest.fingerprint) return jobError('JOB_CONFLICT', 409);
      return this.status(ownerId, existing._id);
    }
    const kind = manifest.purpose === 'rag-index' ? 'rag.index' : 'document.process';
    if (manifest.files.some(file => file.mediaType !== 'text/plain')) return jobError('JOB_UNAVAILABLE', 503);
    if (manifest.purpose === 'calendar-draft' && (!this.calendarDraftEnabled() || manifest.files.length !== 1 || manifest.consentVersion !== 'calendar-draft-demo-v1')) return jobError('JOB_UNAVAILABLE', 503);
    if (manifest.purpose === 'rag-index' && (manifest.files.length !== 1 || manifest.consentVersion !== 'rag-demo-v1' || process.env.LENS_RAG_INDEX_ENABLED !== 'true')) return jobError('JOB_UNAVAILABLE', 503);
    await this.assertAvailable(manifest.purpose);
    // Text-only admission is intentional until real bounded media inspection is registered.
    if (manifest.files.some(file => file.byteLength > TEXT_BYTES)) return jobError('JOB_INPUT_INVALID', 413);
    const now = new Date(), day = now.toISOString().slice(0, 10), id = randomUUID();
    const job: CloudJob = { _id: id, ownerId, manifest, kind, state: 'uploading', accepted: false, generation: 1,
      stateVersion: 1, createdAt: now, deadline: new Date(+now + 900_000), expiresAt: new Date(+now + DAY),
      runtimeVersion: 2, executions: 0, dispatches: 0,
      // Do not let DB TTL delete records before payload cleanup has acknowledged completion.
      purgeAt: new Date('9999-01-01'), inputs: {}, uploads: {}, quotaDay: day, reserved: true, executionNeverStarted: true };
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        // Serialize admission against account deletion; a guard checked before a transaction is not enough.
        if (!mongo.ObjectId.isValid(ownerId) || !(await this.connection.db!.collection('users').updateOne({ _id: new mongo.ObjectId(ownerId), status: 'active' },
          { $inc: { cloudAdmissionRevision: 1 } }, { session })).matchedCount) return jobError('JOB_PERMISSION_REQUIRED', 401);
        const quota = await this.quotas.findOne({ _id: ownerId }, { session });
        if (quota?.pending) return jobError('JOB_QUOTA_EXCEEDED', 429);
        const used = quota?.day === day ? quota.used : 0;
        if (used + manifest.files.length > JOB_LIMITS.dailyFiles) return jobError('JOB_QUOTA_EXCEEDED', 429, new Date(Date.parse(day) + DAY).toISOString());
        await this.quotas.replaceOne({ _id: ownerId }, { day, used: used + manifest.files.length, pending: id }, { upsert: true, session });
        await this.jobs.insertOne(job, { session });
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const duplicate = await this.jobs.findOne({ ownerId, 'manifest.clientRequestId': manifest.clientRequestId });
        if (duplicate?.manifest.fingerprint === manifest.fingerprint) return this.status(ownerId, duplicate._id);
        return jobError('JOB_QUOTA_EXCEEDED', 429);
      }
      throw error;
    } finally { await session.endSession(); }
    return this.snapshot(job);
  }
  async upload(ownerId: string, id: string, fileId: string, source: Readable) {
    const job = await this.owned(ownerId, id);
    const file = job.manifest.files.find(file => file.fileId === fileId);
    if (!file || job.state !== 'uploading') return jobError('JOB_CONFLICT', 409);
    if (job.inputs[fileId]) return this.snapshot(job);
    await this.assertAvailable(job.manifest.purpose);
    const token = randomUUID(), blobId = new mongo.ObjectId();
    const claimed = await this.jobs.updateOne({ _id: id, ownerId, generation: job.generation, state: 'uploading',
      [`uploads.${fileId}`]: { $exists: false }, [`inputs.${fileId}`]: { $exists: false } },
      { $set: { [`uploads.${fileId}`]: { token, blobId: String(blobId), until: new Date(Date.now() + 60_000) } } });
    if (!claimed.modifiedCount) return jobError('JOB_CONFLICT', 409);
    const output = this.bucket.openUploadStreamWithId(blobId, String(blobId), { metadata: { ownerId, jobId: id } });
    const digest = createHash('sha256'); const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0, chars = 0;
    const abort = () => { source.destroy(new Error('UPLOAD_TIMEOUT')); output.destroy(new Error('UPLOAD_TIMEOUT')); };
    const timeout = setTimeout(abort, 60_000);
    output.on('error', () => undefined);
    try {
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > file.byteLength || bytes > JOB_LIMITS.fileBytes) return jobError('JOB_INPUT_INVALID', 413);
        const text = decoder.decode(buffer, { stream: true }); chars += text.length;
        if (chars > (job.kind === 'rag.index' || job.manifest.purpose === 'calendar-draft' ? TEXT_BYTES : TEXT_CHARS) || text.includes('\0')) return jobError('JOB_INPUT_INVALID', 422);
        digest.update(buffer);
        if (!output.write(buffer)) await once(output, 'drain');
      }
      chars += decoder.decode().length;
      if (chars > (job.kind === 'rag.index' || job.manifest.purpose === 'calendar-draft' ? TEXT_BYTES : TEXT_CHARS) || bytes !== file.byteLength || digest.digest('hex') !== file.sha256) return jobError('JOB_INPUT_INVALID', 422);
      const finished = once(output, 'finish'); output.end(); await finished;
      if (job.kind === 'rag.index') {
        const parts: Buffer[] = [];
        for await (const chunk of this.bucket.openDownloadStream(blobId)) parts.push(chunk);
        try {
          const batch = parseRagIndexInput({ text: Buffer.concat(parts).toString('utf8') });
          if (batch.ownerId !== undefined && batch.ownerId !== ownerId) throw new Error('OWNER_MISMATCH');
          validateChunkBatch({ ...batch, ownerId });
        } catch { return jobError('JOB_INPUT_INVALID', 422); }
      }
      if (job.manifest.purpose === 'calendar-draft') {
        const parts: Buffer[] = []; for await (const chunk of this.bucket.openDownloadStream(blobId)) parts.push(chunk);
        try { parseCalendarDocumentInput({ text: Buffer.concat(parts).toString('utf8') }); } catch { return jobError('JOB_INPUT_INVALID', 422); }
      }
      const persisted = await this.jobs.updateOne({ _id: id, ownerId, state: 'uploading', generation: job.generation,
        [`uploads.${fileId}.token`]: token, expiresAt: { $gt: new Date() }, deadline: { $gt: new Date() } },
        { $set: { [`inputs.${fileId}`]: String(output.id) }, $unset: { [`uploads.${fileId}`]: '' }, $inc: { stateVersion: 1 } });
      if (!persisted.modifiedCount) { await this.bucket.delete(output.id); return jobError('JOB_CONFLICT', 409); }
      return this.status(ownerId, id);
    } catch (error) {
      if (!output.writableFinished) await output.abort().catch(() => undefined);
      else await this.bucket.delete(output.id).catch(() => undefined);
      if (error instanceof HttpException) throw error;
      return jobError(error instanceof TypeError ? 'JOB_INPUT_INVALID' : 'JOB_UNAVAILABLE', error instanceof TypeError ? 422 : 503);
    } finally {
      clearTimeout(timeout);
      // A durable ticket remains until both the file and any incomplete chunks are gone.
      if (!await this.connection.db!.collection('document_inputs.chunks').findOne({ files_id: blobId }))
        await this.jobs.updateOne({ _id: id, [`uploads.${fileId}.token`]: token }, { $unset: { [`uploads.${fileId}`]: '' } });
    }
  }
  async submit(ownerId: string, id: string) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const job = await this.jobs.findOne({ _id: id, ownerId }, { session });
        if (!job) return jobError('JOB_NOT_FOUND', 404);
        if (job.expiresAt <= new Date() || job.deadline <= new Date()) return jobError('JOB_EXPIRED', 410);
        if (job.accepted) return;
        await this.assertAvailable(job.manifest.purpose);
        if (job.state !== 'uploading' || job.manifest.files.some(file => !job.inputs[file.fileId])) return jobError('JOB_NOT_READY', 409);
        const quota = await this.quotas.findOne({ _id: ownerId, pending: id }, { session });
        if (!quota) return jobError('JOB_QUOTA_EXCEEDED', 429);
        await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'uploading' }, { $set: {
          accepted: true, state: this.handlers.supports(job.kind, job.manifest.purpose) ? 'dispatch_pending' : 'waiting_handler',
          outbox: true, dispatchAt: new Date() }, $inc: { stateVersion: 1 } }, { session });
      });
    } finally { await session.endSession(); }
    return this.status(ownerId, id);
  }
  async result(ownerId: string, id: string) {
    const job = await this.owned(ownerId, id);
    if (job.state !== 'succeeded' || !job.result) return jobError('JOB_NOT_READY', 409);
    return { version: 1, mode: 'remote', jobId: id, resultVersion: job.stateVersion, checksum: job.checksum, output: job.result };
  }
  async cancel(ownerId: string, id: string) {
    await this.owned(ownerId, id, true);
    await this.jobs.updateOne({ _id: id, ownerId, state: { $nin: [...terminal, 'deletion_pending'] } }, {
      $set: { state: 'cancelled', outbox: false, cleanupPending: true }, $inc: { generation: 1, stateVersion: 1 }, $unset: { result: '', checksum: '' } });
    const job = await this.owned(ownerId, id, true); await this.cleanup(job);
    return this.snapshot(await this.owned(ownerId, id, true));
  }
  async remove(ownerId: string, id: string) {
    const job = await this.owned(ownerId, id, true);
    if (job.state === 'deleted') return this.snapshot(job);
    await this.jobs.updateOne({ _id: id, ownerId, state: { $nin: ['deleted', 'deletion_pending'] } }, {
      $set: { state: 'deletion_pending', outbox: false, cleanupPending: true }, $inc: { generation: 1, stateVersion: 1 }, $unset: { result: '', checksum: '' } });
    await this.cleanup(await this.owned(ownerId, id, true));
    return this.snapshot(await this.owned(ownerId, id, true));
  }
  private async cleanup(job: CloudJob) {
    // Active uploads get 60s to stop; never claim physical erasure while a writer remains.
    if (Object.values(job.uploads).some(upload => upload.until > new Date())) return;
    if (job.leaseUntil && job.leaseUntil > new Date()) return;
    // Raw input retention must not depend on an optional derived-artifact handler.
    const blobs = await this.connection.db!.collection('document_inputs.files').find({ 'metadata.jobId': job._id }).toArray();
    for (const blob of blobs) await this.bucket.delete(blob._id);
    for (const upload of Object.values(job.uploads)) {
      const files_id = new mongo.ObjectId(upload.blobId);
      await this.connection.db!.collection('document_inputs.chunks').deleteMany({ files_id });
      await this.connection.db!.collection('document_inputs.files').deleteOne({ _id: files_id });
    }
    if (job.accepted && job.state !== 'succeeded' && job.executionNeverStarted !== true) {
      if (!this.handlers.supports(job.kind, job.manifest.purpose)) return;
      const cleanupLease = randomUUID();
      const claimed = await this.jobs.updateOne({ _id: job._id, generation: job.generation, state: job.state,
        $or: [{ leaseUntil: { $lte: new Date() } }, { leaseUntil: { $exists: false } }] },
        { $set: { lease: cleanupLease, leaseUntil: new Date(Date.now() + 60_000) } });
      if (!claimed.modifiedCount) return;
      const assertCurrent = async () => {
        if (!await this.jobs.findOne({ _id: job._id, generation: job.generation, state: job.state, lease: cleanupLease,
          leaseUntil: { $gt: new Date() } })) throw new Error('CLEANUP_FENCED');
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([this.handlers.cleanup(job.kind, { version: 1, ownerId: job.ownerId, jobId: job._id, generation: job.generation, lease: cleanupLease, assertCurrent }),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('CLEANUP_TIMEOUT')), 30_000); })]); }
      finally { clearTimeout(timer); }
      await assertCurrent();
    }
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const current = await this.jobs.findOne({ _id: job._id, generation: job.generation }, { session });
        if (!current) return;
        const quota = await this.quotas.findOne({ _id: job.ownerId }, { session });
        if (quota?.pending === job._id) await this.quotas.updateOne({ _id: job.ownerId, pending: job._id }, {
          $set: { pending: null }, ...(!job.accepted && quota.day === job.quotaDay && job.reserved ? { $inc: { used: -job.manifest.files.length } } : {}) }, { session });
        await this.jobs.updateOne({ _id: job._id, generation: job.generation }, { $set: { inputs: {}, uploads: {}, reserved: false, cleanupPending: false,
          ...(job.state === 'deletion_pending' ? { state: 'deleted' } : {}), purgeAt: new Date(+job.createdAt + 30 * DAY) }, $unset: { checkpoint: '', lease: '', leaseUntil: '' } }, { session });
      });
    } finally { await session.endSession(); }
  }
  async dispatch(queue: Queue, limit = 3) {
    if (this.poisoned || this.dispatching) return; this.dispatching = true;
    try {
      const support = await this.availability?.read();
      const now = new Date(), kinds = [...this.handlers.kinds()], purposes = this.handlers.purposes().filter(purpose => !support || support[purpose].available);
      // Park missing handlers in Mongo, not a delayed/retrying Redis execution loop.
      const unavailable = await this.jobs.find({ accepted: true, outbox: true,
        $or: [{ kind: { $nin: kinds } }, { 'manifest.purpose': { $nin: purposes } }],
        state: { $in: ['dispatch_pending', 'queued'] }, expiresAt: { $gt: now }, deadline: { $gt: now } }).sort({ createdAt: 1 }).limit(30).toArray();
      for (const job of unavailable) await this.jobs.updateOne({ _id: job._id, generation: job.generation, state: job.state, outbox: true },
        { $set: { state: 'waiting_handler' }, $inc: { stateVersion: 1 } });
      const ready = kinds.length ? await this.jobs.find({ state: 'waiting_handler', accepted: true, outbox: true,
        kind: { $in: kinds }, 'manifest.purpose': { $in: purposes }, expiresAt: { $gt: now }, deadline: { $gt: now } }).sort({ createdAt: 1 }).limit(30).toArray() : [];
      for (const job of ready) await this.jobs.updateOne({ _id: job._id, generation: job.generation, state: 'waiting_handler',
        outbox: true, expiresAt: { $gt: new Date() }, deadline: { $gt: new Date() } },
        { $set: { state: 'dispatch_pending', dispatchAt: now }, $inc: { stateVersion: 1 } });
      // Bound document queue backlog independently of Calendar load. Do not use limit(0), which means unlimited in Mongo.
      const alreadyQueued = await this.jobs.countDocuments({ state: 'queued', dispatchAt: { $gt: new Date() } });
      const slots = Math.max(0, Math.min(3, limit) - alreadyQueued);
      const due = slots && kinds.length ? await this.jobs.find({ outbox: true, kind: { $in: kinds }, 'manifest.purpose': { $in: purposes }, state: { $in: ['dispatch_pending', 'queued'] },
        dispatchAt: { $lte: new Date() }, expiresAt: { $gt: new Date() }, deadline: { $gt: new Date() } }).sort({ createdAt: 1 }).limit(slots).toArray() : [];
      for (const job of due) {
        if (job.runtimeVersion === 2 && (job.dispatches ?? 0) >= 5) {
          await this.jobs.updateOne({ _id: job._id, generation: job.generation, state: job.state }, { $set: { state: 'failed', error: 'JOB_UNAVAILABLE', outbox: false, cleanupPending: true }, $inc: { stateVersion: 1 } }); continue;
        }
        // Reserve reconstruction budget before queue I/O; a lost ACK cannot reset it.
        const reserved = await this.jobs.updateOne({ _id: job._id, generation: job.generation, state: job.state, dispatchAt: job.dispatchAt },
          { $set: { dispatchAt: new Date(Date.now() + 60_000) }, ...(job.runtimeVersion === 2 ? { $inc: { dispatches: 1 } } : {}) });
        if (!reserved.modifiedCount) continue;
        try {
          await queue.add(job.kind, { id: job._id, generation: job.generation, execution: job.executions ?? 0 }, { priority: 1, jobId: `document-${job._id}-${job.generation}`, removeOnComplete: true, removeOnFail: true });
        } catch (error) {
          // Same stable queue ID makes a lost add ACK safe to reconcile; budget reservation remains spent.
          await this.jobs.updateOne({ _id: job._id, generation: job.generation, outbox: true, state: job.state }, { $set: { dispatchAt: new Date() } });
          throw error;
        }
        // Keep durable outbox marker until claim; a crash between add/update cannot lose acceptance.
        await this.jobs.updateOne({ _id: job._id, generation: job.generation, outbox: true, state: { $in: ['dispatch_pending', 'queued'] } }, {
          $set: { state: 'queued', dispatchAt: new Date(Date.now() + 60_000) }, $inc: { stateVersion: 1 } });
      }
      // At most three waiting document jobs, then promote one Calendar job into the same FIFO priority.
      // Never reinsert an already promoted job at the tail; continual document arrivals must not starve it.
      const calendar = (await queue.getPrioritized(0, 7)).find(job => job.name === 'calendar');
      if (calendar && calendar.priority !== 1) await calendar.changePriority({ priority: 1 });
      await this.sweep();
    } finally { this.dispatching = false; }
  }
  async sweep() {
    const now = new Date();
    const uploading = await this.jobs.find({ state: 'uploading' }).sort({ createdAt: 1 }).limit(30).toArray();
    for (const job of uploading) if (Object.values(job.uploads).some(upload => upload.until <= now)) await this.jobs.updateOne({ _id: job._id, state: 'uploading', generation: job.generation }, {
      $set: { state: 'failed', outbox: false, cleanupPending: true }, $inc: { generation: 1, stateVersion: 1 } });
    // Only a persisted, validated result is safe to resume after an unknown process death.
    await this.jobs.updateMany({ runtimeVersion: 2, state: 'processing', leaseUntil: { $lte: now }, 'checkpoint.phase': 'validated_result' },
      { $set: { state: 'dispatch_pending', outbox: true, dispatchAt: now, stage: 'recovering_result' }, $inc: { generation: 1, stateVersion: 1 }, $unset: { lease: '', leaseUntil: '' } });
    // Unknown provider effects/legacy history are never replayed blindly.
    await this.jobs.updateMany({ state: 'processing', leaseUntil: { $lte: now } }, { $set: { state: 'failed', stage: 'recovery_required', error: 'JOB_UNAVAILABLE', cleanupPending: true }, $inc: { generation: 1, stateVersion: 1 } });
    await this.jobs.updateMany({ state: { $nin: ['expired', 'deleted', 'deletion_pending'] }, $or: [{ expiresAt: { $lte: now } },
      { state: { $in: ['uploading', 'waiting_handler', 'dispatch_pending', 'queued', 'processing'] }, deadline: { $lte: now } }] }, {
      $set: { state: 'expired', outbox: false, cleanupPending: true }, $unset: { result: '', checksum: '' }, $inc: { generation: 1, stateVersion: 1 } });
    const cleanupStates: State[] = [...terminal, 'deletion_pending'];
    const cleanup = await this.jobs.find({ state: { $in: cleanupStates },
      $or: [{ reserved: true }, { cleanupPending: true }, { state: 'deletion_pending' }] }).sort({ cleanupAttemptAt: 1, createdAt: 1 }).limit(30).toArray();
    for (const job of cleanup) {
      await this.jobs.updateOne({ _id: job._id }, { $set: { cleanupAttemptAt: new Date() } });
      // One broken processor must not prevent unrelated owners' cleanup.
      await this.cleanup(job).catch(() => undefined);
    }
  }
  async process(id: string, assertWorker: () => Promise<void>, delivery?: { generation?: number; execution?: number }) {
    if (this.poisoned) throw new Error('WORKER_UNHEALTHY');
    await assertWorker();
    const pending = await this.jobs.findOne({ _id: id, accepted: true, state: { $in: ['dispatch_pending', 'queued'] },
      deadline: { $gt: new Date() }, expiresAt: { $gt: new Date() } });
    if (!pending) return;
    if (delivery && (delivery.generation !== pending.generation || delivery.execution !== (pending.executions ?? 0))) return;
    const resumeOnly = (pending.checkpoint as any)?.phase === 'validated_result';
    if (pending.runtimeVersion === 2 && ((pending.executions ?? 0) >= 3 && !resumeOnly || pending.dispatchAt && pending.dispatchAt > new Date() && pending.state === 'dispatch_pending')) return;
    if (!this.handlers.supports(pending.kind, pending.manifest.purpose) ||
      this.availability && !(await this.availability.read())[pending.manifest.purpose].available) {
      await this.jobs.updateOne({ _id: id, generation: pending.generation, state: { $in: ['dispatch_pending', 'queued'] }, outbox: true },
        { $set: { state: 'waiting_handler' }, $inc: { stateVersion: 1 } });
      return;
    }
    const lease = randomUUID(), now = new Date();
    const job = await this.jobs.findOneAndUpdate({ _id: id, accepted: true, generation: pending.generation, state: { $in: ['dispatch_pending', 'queued'] },
      deadline: { $gt: now }, expiresAt: { $gt: now } }, {
      $inc: { stateVersion: 1, ...(pending.runtimeVersion === 2 && !resumeOnly ? { executions: 1 } : {}) }, $set: { state: 'processing', lease, leaseUntil: new Date(+now + 60_000), outbox: false, providerStarted: false }, $unset: { executionNeverStarted: '', diagnostic: '', error: '' } }, { returnDocument: 'after' });
    if (!job) return;
    const controller = new AbortController();
    const assertCurrent = async () => {
      await assertWorker();
      if (controller.signal.aborted || !await this.jobs.findOne({ _id: id, generation: job.generation, state: 'processing', lease,
        deadline: { $gt: new Date() }, expiresAt: { $gt: new Date() }, leaseUntil: { $gt: new Date() } })) throw new Error('JOB_FENCED');
    };
    const heartbeat = setInterval(() => { void assertCurrent().then(() => this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease },
      { $set: { leaseUntil: new Date(Date.now() + 60_000) } })).catch(() => controller.abort()); }, 10_000);
    const timeout = setTimeout(() => controller.abort(), Math.max(1, Math.min(job.runtimeVersion === 2 ? 90_000 : 600_000, +job.deadline - Date.now())));
    let failurePhase: JobFailurePhase = 'input';
    try {
      let text = ''; let ragResult: RagIndexResult | undefined; let calendarResult: CalendarDocumentResult | undefined;
      for (const file of job.manifest.files) {
        failurePhase = 'input';
        await assertCurrent();
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of this.bucket.openDownloadStream(new mongo.ObjectId(job.inputs[file.fileId]))) {
          bytes += chunk.length; if (bytes > file.byteLength) throw new JobFailureError('JOB_INPUT_INVALID'); chunks.push(chunk);
        }
        const context: JobExecutionContext = { version: 1, ownerId: job.ownerId, jobId: id, generation: job.generation, lease,
          deadline: +job.deadline, inputFingerprint: job.manifest.fingerprint, signal: controller.signal, assertCurrent,
          purpose: job.manifest.purpose, referenceTime: job.manifest.referenceTime, timezone: job.manifest.timezone,
          resumeCheckpoint: job.checkpoint,
          beforeProvider: async () => { await assertCurrent();
            if (resumeOnly) throw new Error('JOB_FENCED');
            await this.assertAvailable(job.manifest.purpose);
            const changed = await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease, providerStarted: false, leaseUntil: { $gt: new Date() } }, { $set: { providerStarted: true } });
            if (!changed.modifiedCount) throw new Error('JOB_FENCED');
          },
          progress: async (stage, fraction) => { await assertCurrent();
            if (!/^[a-z_]{1,40}$/.test(stage) || !Number.isFinite(fraction) || fraction < 0 || fraction >= 1) throw new JobFailureError('JOB_INPUT_INVALID');
            const changed = await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease, leaseUntil: { $gt: new Date() } },
              { $set: { stage }, $max: { progress: fraction }, $inc: { stateVersion: 1 } });
            if (!changed.modifiedCount && !changed.matchedCount) throw new Error('JOB_FENCED');
          },
          checkpoint: async value => { await assertCurrent(); if (Buffer.byteLength(JSON.stringify(value)) > (job.manifest.purpose === 'calendar-draft' ? 1024 * 1024 : 16384)) throw new Error('CHECKPOINT_TOO_LARGE');
            const changed = await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease, leaseUntil: { $gt: new Date() }, deadline: { $gt: new Date() } }, { $set: { checkpoint: value } });
            if (!changed.matchedCount) throw new Error('JOB_FENCED'); } };
        failurePhase = 'handler';
        let settled = false;
        const execution = this.handlers.execute(job.kind, { text: Buffer.concat(chunks).toString('utf8'), fileId: file.fileId }, context).finally(() => { settled = true; });
        let abort: () => void = () => undefined;
        let output: any;
        try {
          output = await Promise.race([execution, new Promise<never>((_resolve, reject) => {
            abort = () => reject(new Error('JOB_CANCELLED')); controller.signal.addEventListener('abort', abort, { once: true });
            if (controller.signal.aborted) abort();
          })]);
        } finally { controller.signal.removeEventListener('abort', abort); if (controller.signal.aborted && !settled) this.poisoned = true; }
        failurePhase = 'result_validation';
        if (job.kind === 'rag.index') {
          const input = parseRagIndexInput({ text: Buffer.concat(chunks).toString('utf8') });
          ragResult = parseRagIndexResult(output);
          if (ragResult.documentId !== input.documentId || ragResult.version !== input.version || ragResult.chunkCount !== input.chunks.length ||
            ragResult.dimensions < 1 || ragResult.dimensions > 65_536 || !ragResult.embeddingModel || ragResult.embeddingModel.length > 256 ||
            Date.parse(ragResult.expiresAt) <= Date.now() || Date.parse(ragResult.expiresAt) > Date.now() + DAY) throw new JobFailureError('JOB_RESULT_INVALID');
          continue;
        }
        if (job.manifest.purpose === 'calendar-draft') {
          calendarResult = parseCalendarDocumentResult(output);
          const input = parseCalendarDocumentInput({ text: Buffer.concat(chunks).toString('utf8') });
          // Revalidate full candidate schema, provenance and server binding, including resumed results.
          const rebound = bindCalendarCandidates({ drafts: calendarResult.drafts.map(({ title, date, start, end, allDay, endDate, sourceRefs }) => ({ title, date, start, end, allDay, endDate, sourceRefs })), truncated: calendarResult.truncated },
            input, job.manifest.referenceTime, job.manifest.timezone, calendarResult.provider, calendarResult.model);
          if (JSON.stringify(rebound) !== JSON.stringify(calendarResult)) throw new JobFailureError('JOB_RESULT_INVALID');
          continue;
        }
        if (!output || output.kind !== 'extracted-text' || typeof output.text !== 'string') throw new JobFailureError('JOB_RESULT_INVALID');
        text += (text ? '\n\n' : '') + output.text;
        if (text.length > 50_000) throw new Error('JOB_RESULT_TOO_LARGE');
      }
      await assertCurrent();
      const result = calendarResult ?? ragResult ?? { kind: 'extracted-text' as const, text };
      const checksumText = calendarResult || ragResult ? JSON.stringify(result) : text;
      failurePhase = 'commit';
      const session = await this.connection.startSession();
      try {
        await session.withTransaction(async () => {
          const changed = await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease,
            leaseUntil: { $gt: new Date() }, deadline: { $gt: new Date() } }, { $set: { state: 'succeeded', progress: 1,
              result, checksum: createHash('sha256').update(checksumText).digest('hex'), stage: 'result_committed',
              expiresAt: new Date(Math.min(Date.now() + DAY, +job.createdAt + 2 * DAY)) }, $unset: { diagnostic: '', error: '' }, $inc: { stateVersion: 1 } }, { session });
          if (!changed.modifiedCount) throw new Error('JOB_FENCED');
          await this.connection.db!.collection('document_job_completions').updateOne({ jobId: id, generation: job.generation }, {
            $setOnInsert: { ownerId: job.ownerId, jobId: id, generation: job.generation, resultVersion: job.stateVersion + 1, createdAt: new Date() } }, { upsert: true, session });
        });
      } finally { await session.endSession(); }
    } catch (error) {
      // withTransaction can return an uncertain ACK. Majority read-back precedes any recovery decision.
      const current = await this.jobs.findOne({ _id: id }, { readConcern: { level: 'majority' } });
      if (current?.state === 'succeeded' || current?.generation !== job.generation) return;
      // Refused before any provider effect: a short cooldown, or a quota/budget whose reset is known. The retry
      // below still needs retryAt < deadline, so a day-long quota fails now with its own diagnostic.
      const definitiveRetry = error instanceof AiProviderError && !error.partial && (error.code === 'RATE_LIMITED' ||
        (['COOLDOWN', 'QUOTA_EXHAUSTED', 'BUDGET_EXCEEDED'].includes(error.code) && error.retryAfterMs !== undefined));
      const delay = Math.max(500 + Math.floor(Math.random() * Math.min(30_000, 1000 * 2 ** (job.executions ?? 1))), definitiveRetry ? error.retryAfterMs ?? 60_000 : 0);
      const retryAt = new Date(Date.now() + delay);
      const resume = (current?.checkpoint as any)?.phase === 'validated_result';
      const retry = job.runtimeVersion === 2 && (job.executions ?? 3) < 3 && retryAt < job.deadline && !controller.signal.aborted && (definitiveRetry || resume);
      await this.jobs.updateOne({ _id: id, generation: job.generation, state: 'processing', lease, leaseUntil: { $gt: new Date() } }, retry ? {
        $set: { state: 'dispatch_pending', stage: 'retry_scheduled', outbox: true, dispatchAt: retryAt, error: 'JOB_UNAVAILABLE', diagnostic: jobDiagnostic(error, failurePhase) },
        $inc: { generation: 1, stateVersion: 1 }, $unset: { lease: '', leaseUntil: '' },
      } : { $set: { state: 'failed', stage: current?.providerStarted && (controller.signal.aborted || error instanceof AiProviderError && ['TIMEOUT', 'UNAVAILABLE', 'ABORTED'].includes(error.code)) ? 'provider_effect_unknown' : 'failed',
        error: 'JOB_UNAVAILABLE', diagnostic: jobDiagnostic(error, failurePhase), cleanupPending: true }, $inc: { stateVersion: 1 } });
    } finally {
      clearInterval(heartbeat); clearTimeout(timeout);
      const cleanupStates: State[] = [...terminal, 'deletion_pending'];
      await this.jobs.updateOne({ _id: id, lease, state: { $in: cleanupStates } }, { $unset: { lease: '', leaseUntil: '' } });
      const latest = await this.jobs.findOne({ _id: id }); if (latest && cleanupStates.includes(latest.state)) await this.cleanup(latest);
    }
  }
}
