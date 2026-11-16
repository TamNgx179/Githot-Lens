import { Injectable, Module } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { FeatureFlagsService } from '../feature-flags/services/feature-flags.service.js';
import { NotificationsModule } from './notifications.module.js';
import { NotificationsService } from './notifications.service.js';

export type PushOutcome = 'sending' | 'sent' | 'skipped' | 'failed' | 'stale' | 'unknown' | 'retry';
/** Written by CloudJobsService in the same transaction as the succeeded result (durable outbox). */
interface JobCompletion {
  _id: mongo.ObjectId; jobId: string; generation: number; ownerId: string; resultVersion: number; createdAt: Date;
  push?: { state: PushOutcome; at: Date; sent?: number; code?: string; attempts?: number; nextAt?: Date; devices?: string[] };
}
/** A "ready" ping older than this is noise; the app refetches on foreground anyway (BR-19). */
export const PUSH_FRESH_MS = 15 * 60_000;
/** A claim this old means the sender died mid-send. Delivery is unknown, so never resend (no duplicates). */
export const PUSH_CLAIM_MS = 2 * 60_000;
/** Attempts per completion, first one included. */
export const PUSH_MAX_ATTEMPTS = 3;
/** Wait before attempt n+1 (n = attempts already made). Both fit inside the freshness window. */
export const PUSH_RETRY_MS = [30_000, 120_000] as const;

/**
 * Worker-only drain of `document_job_completions`. Never called from the API process and never an
 * HTTP endpoint. Dedupe by (jobId, generation) claim. A transient provider failure is retried with
 * backoff, at most PUSH_MAX_ATTEMPTS and only while the result is fresh; devices already reached are
 * recorded on the completion so a retry never notifies them again. A claim interrupted mid-send is
 * never resent (delivery unknown). A push failure never changes the job (BR-20).
 */
@Injectable()
export class JobReadyPushDispatcher {
  readonly completions: mongo.Collection<JobCompletion>;
  private readonly jobs: mongo.Collection<{ _id: string; ownerId: string; generation: number; state: string }>;
  private draining = false;
  constructor(@InjectConnection() connection: Connection, private readonly notifications: NotificationsService,
    private readonly flags: FeatureFlagsService) {
    this.completions = connection.db!.collection<JobCompletion>('document_job_completions');
    this.jobs = connection.db!.collection('document_jobs');
  }

  async drain(limit = 20) {
    const tally: Record<Exclude<PushOutcome, 'sending'>, number> = { sent: 0, skipped: 0, failed: 0, stale: 0, unknown: 0, retry: 0 };
    if (this.draining) return tally;
    this.draining = true;
    try {
      const now = Date.now(), fresh = new Date(now - PUSH_FRESH_MS);
      // Every query is bounded by createdAt so it rides the existing TTL index.
      tally.stale += (await this.completions.updateMany({ push: { $exists: false }, createdAt: { $lte: fresh, $gt: new Date(now - 31 * 86_400_000) } },
        { $set: { push: { state: 'stale', at: new Date() } } })).modifiedCount;
      tally.unknown += (await this.completions.updateMany({ 'push.state': 'sending', 'push.at': { $lte: new Date(now - PUSH_CLAIM_MS) }, createdAt: { $gt: new Date(now - 86_400_000) } },
        { $set: { 'push.state': 'unknown', 'push.code': 'SENDER_INTERRUPTED' } })).modifiedCount;
      // A scheduled retry whose result went stale is closed with what it achieved, never sent late.
      tally.sent += (await this.completions.updateMany({ 'push.state': 'retry', 'push.sent': { $gt: 0 }, createdAt: { $lte: fresh, $gt: new Date(now - 86_400_000) } },
        { $set: { 'push.state': 'sent', 'push.code': 'RETRY_EXPIRED' }, $unset: { 'push.nextAt': '' } })).modifiedCount;
      tally.failed += (await this.completions.updateMany({ 'push.state': 'retry', createdAt: { $lte: fresh, $gt: new Date(now - 86_400_000) } },
        { $set: { 'push.state': 'failed', 'push.code': 'RETRY_EXPIRED' }, $unset: { 'push.nextAt': '' } })).modifiedCount;
      const disabled = process.env.FCM_ENABLED !== 'true' ? 'PUSH_NOT_CONFIGURED' : !await this.flags.isEnabled('jobReadyPush') ? 'FEATURE_DISABLED' : null;
      if (disabled) {
        // Mark instead of leaving pending, so enabling later cannot blast old completions.
        tally.skipped += (await this.completions.updateMany({ push: { $exists: false }, createdAt: { $gt: fresh } },
          { $set: { push: { state: 'skipped', at: new Date(), code: disabled } } })).modifiedCount;
        return tally;
      }
      for (let count = 0; count < limit; count++) {
        const claim = await this.completions.findOneAndUpdate(
          { createdAt: { $gt: fresh }, $or: [{ push: { $exists: false } }, { 'push.state': 'retry', 'push.nextAt': { $lte: new Date() } }] },
          { $set: { 'push.state': 'sending', 'push.at': new Date() }, $inc: { 'push.attempts': 1 }, $unset: { 'push.nextAt': '' } },
          { sort: { createdAt: 1 }, returnDocument: 'after' });
        if (!claim) break;
        const outcome = await this.send(claim);
        tally[outcome.state]++;
        await this.completions.updateOne({ _id: claim._id, 'push.state': 'sending' }, { $set: { push: { ...outcome, attempts: claim.push?.attempts ?? 1, at: new Date() } } });
      }
      return tally;
    } finally { this.draining = false; }
  }

  private async send(claim: JobCompletion): Promise<{ state: 'sent' | 'skipped' | 'failed' | 'retry'; sent?: number; code?: string; nextAt?: Date; devices?: string[] }> {
    // Re-read the job: a cancel/delete/account deletion after commit must not announce a result.
    const job = await this.jobs.findOne({ _id: claim.jobId, ownerId: claim.ownerId, generation: claim.generation, state: 'succeeded' }, { projection: { _id: 1 } });
    if (!job) return { state: 'skipped', code: 'JOB_NOT_READY' };
    const before = claim.push?.devices ?? [];
    try {
      const result = await this.notifications.sendJobReady(claim.ownerId, claim.jobId, before);
      const devices = [...before, ...result.delivered], sent = devices.length;
      if (result.retry) {
        const attempts = claim.push?.attempts ?? 1;
        const nextAt = new Date(Date.now() + (PUSH_RETRY_MS[attempts - 1] ?? Infinity));
        if (attempts < PUSH_MAX_ATTEMPTS && +nextAt < +claim.createdAt + PUSH_FRESH_MS) return { state: 'retry', sent, devices, nextAt, code: 'PUSH_TEMPORARILY_UNAVAILABLE' };
        return sent > 0 ? { state: 'sent', sent, devices, code: 'PARTIAL_DELIVERY' } : { state: 'failed', sent: 0, code: 'PUSH_TEMPORARILY_UNAVAILABLE' };
      }
      return sent > 0 ? { state: 'sent', sent, devices } : { state: 'skipped', sent: 0, code: 'NO_ELIGIBLE_DEVICE' };
    } catch (error) {
      const code = (error as { response?: { code?: unknown } } | null)?.response?.code;
      return { state: 'failed', code: typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : 'PUSH_FAILED' };
    }
  }
}

/** Imported by AppModule; only the worker composition root calls `drain`. */
@Module({ imports: [NotificationsModule], providers: [JobReadyPushDispatcher], exports: [JobReadyPushDispatcher] })
export class JobReadyPushModule {}
