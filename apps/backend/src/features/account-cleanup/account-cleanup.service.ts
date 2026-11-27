import { Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';

const DAY = 86_400_000;
export const ACCOUNT_CLEANUP_DEADLINE_MS = DAY;
export const ACCOUNT_CLEANUP_ATTEMPTS = 5;
const retryDelays = [30_000, 120_000, 600_000, 3_600_000];
export interface CleanupChannel { id: string; resourceId: string; expiresAt?: Date }
export interface CleanupGrant {
  credentials: string; quotaIdentity: string; channels: CleanupChannel[];
  stopped: number; revoked: boolean; attempts: number;
}
export interface CleanupProvider {
  stop(grant: CleanupGrant, channel: CleanupChannel, check: () => Promise<void>): Promise<void>;
  revoke(grant: CleanupGrant, check: () => Promise<void>): Promise<void>;
}
export interface AccountCleanup {
  _id: string; ownerId: string; state: 'pending' | 'complete' | 'attention';
  provider: 'pending' | 'complete' | 'failed' | 'expired' | 'not-needed';
  providerAttention?: boolean; error?: string;
  createdAt: Date; dueAt: Date; deadline: Date; purgeAt?: Date; finishedAt?: Date;
  runCount: number; lease?: string; leaseUntil?: Date;
}
type StoredConnection = { userId: string; generation: number; credentials?: string; quotaIdentity?: string };
type StoredChannel = { _id: string; generation: number; resourceId?: string; expiresAt: Date };
type OldCleanup = { generation: number; payload?: { credentials?: string; quotaIdentity?: string; channels?: CleanupChannel[] } };
export interface CalendarGrantFence {
  _id: string; version: number; receipts?: string[]; blockedUntil?: Date; expiresAt: Date;
}

/** No provider calls or Calendar feature dependency in the Auth transaction. */
@Injectable()
export class AccountCleanupService implements OnModuleInit {
  readonly receipts: mongo.Collection<AccountCleanup>;
  readonly payloads: mongo.Collection<{ _id: string; groups: CleanupGrant[]; expiresAt: Date }>;
  readonly grants: mongo.Collection<CalendarGrantFence>;
  constructor(@InjectConnection() readonly connection: Connection) {
    this.receipts = connection.db!.collection<AccountCleanup>('account_cleanup');
    this.payloads = connection.db!.collection('account_cleanup_payloads');
    this.grants = connection.db!.collection('calendar_grant_cleanup');
  }
  async onModuleInit() {
    await this.receipts.createIndex({ ownerId: 1 }, { unique: true });
    await this.receipts.createIndex({ state: 1, dueAt: 1, leaseUntil: 1 });
    // Only finished, redacted receipts get a purge date. Pending physical cleanup cannot expire silently.
    await this.receipts.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    // Encrypted provider material expires even if the worker is down; receipts contain no credentials.
    await this.payloads.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.grants.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
  async enqueue(ownerId: string, session: mongo.ClientSession) {
    const db = this.connection.db!;
    const current = await db.collection<StoredConnection>('calendar_connections').findOne({ userId: ownerId }, { session });
    const channels = await db.collection<StoredChannel>('calendar_channels').find({ userId: ownerId,
      expiresAt: { $gt: new Date() } }, { session }).limit(257).toArray();
    const previous = await db.collection<OldCleanup>('calendar_jobs').find({ userId: ownerId, kind: 'disconnect-cleanup',
      'payload.credentials': { $type: 'string' } }, { session }).limit(65).toArray();
    if (channels.length > 256 || previous.length > 64) throw new ServiceUnavailableException({ code: 'ACCOUNT_CLEANUP_BACKLOG' });
    const groups: CleanupGrant[] = [];
    const add = (credentials: string, quotaIdentity: string, items: CleanupChannel[]) => {
      let group = groups.find(item => item.credentials === credentials);
      if (!group) { group = { credentials, quotaIdentity, channels: [], stopped: 0, revoked: false, attempts: 0 }; groups.push(group); }
      else if (/^[a-f0-9]{64}$/.test(quotaIdentity)) group.quotaIdentity = quotaIdentity;
      for (const item of items) if (typeof item.id === 'string' && typeof item.resourceId === 'string' &&
        !group.channels.some(channel => channel.id === item.id)) group.channels.push(item);
    };
    for (const old of previous) if (old.payload?.credentials) add(old.payload.credentials, old.payload.quotaIdentity || ownerId, old.payload.channels || []);
    const known = new Set(groups.flatMap(group => group.channels.map(channel => channel.id)));
    if (current?.credentials) {
      const active = channels.filter(channel => channel.generation === current.generation && channel.resourceId);
      add(current.credentials, current.quotaIdentity || ownerId, active.map(channel => ({
        id: String(channel._id), resourceId: channel.resourceId!, expiresAt: channel.expiresAt,
      })));
      active.forEach(channel => known.add(String(channel._id)));
    }
    const unknown = channels.some(channel => !known.has(String(channel._id)));
    const now = new Date();
    const id = createHash('sha256').update('account-cleanup:' + ownerId).digest('hex');
    const receipt: AccountCleanup = { _id: id, ownerId, state: 'pending',
      provider: groups.length ? 'pending' : unknown ? 'failed' : 'not-needed',
      ...(unknown ? { providerAttention: true, error: 'CHANNEL_BINDING_UNAVAILABLE' } : {}),
      createdAt: now, dueAt: now, deadline: new Date(+now + ACCOUNT_CLEANUP_DEADLINE_MS), runCount: 0 };
    await this.receipts.updateOne({ _id: id }, { $setOnInsert: receipt }, { upsert: true, session });
    if (groups.length) await this.payloads.updateOne({ _id: id }, { $setOnInsert: { groups, expiresAt: receipt.deadline } }, { upsert: true, session });
    for (const identity of new Set(groups.map(group => group.quotaIdentity).filter(value => /^[a-f0-9]{64}$/.test(value)))) {
      // Calendar exchange writes the same row in its transaction, closing reconnect-versus-revoke races.
      await this.grants.updateOne({ _id: identity }, { $inc: { version: 1 }, $addToSet: { receipts: id },
        $max: { blockedUntil: new Date(+receipt.deadline + 60_000), expiresAt: new Date(+receipt.deadline + DAY) } }, { upsert: true, session });
    }
    return { id, state: 'pending' as const };
  }
  /** References only in Redis; execution shares lens-jobs' global concurrency and worker singleton. */
  async dispatch(queue: Queue, limit = 3) {
    const now = new Date();
    const rows = await this.receipts.find({ state: 'pending', dueAt: { $lte: now },
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] }).sort({ dueAt: 1 }).limit(limit).toArray();
    for (const row of rows) {
      const jobId = 'account-' + row._id + '-' + row.runCount;
      // A run that ended before taking the lease (lost singleton, unhealthy worker, storage error)
      // leaves runCount unchanged. Its retained finished job would make add() a silent no-op, so the
      // still-due receipt would never run again; waiting/active jobs keep deduplicating as before.
      const state = await queue.getJobState(jobId);
      if (state === 'failed' || state === 'completed') await queue.remove(jobId);
      await queue.add('account.cleanup', { id: row._id }, {
        priority: 1, jobId, attempts: 1, removeOnComplete: { count: 100 }, removeOnFail: { count: 100 },
      });
    }
  }
  async process(id: string, provider: CleanupProvider, assertOwner: () => Promise<void>) {
    await assertOwner();
    const lease = randomUUID(), now = new Date();
    const receipt = await this.receipts.findOneAndUpdate({ _id: id, state: 'pending', dueAt: { $lte: now },
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
    { $set: { lease, leaseUntil: new Date(+now + 120_000) }, $inc: { runCount: 1 } }, { returnDocument: 'after' });
    if (!receipt) return;
    const live = () => ({ _id: id, state: 'pending' as const, lease, leaseUntil: { $gt: new Date() } });
    const check = async () => {
      await assertOwner();
      if (!await this.receipts.findOne(live(), { projection: { _id: 1 } })) throw new Error('ACCOUNT_CLEANUP_FENCED');
    };
    try {
      await check();
      let providerState = receipt.provider;
      let groups = (await this.payloads.findOne({ _id: id, expiresAt: { $gt: new Date() } }))?.groups;
      let attention = receipt.providerAttention === true, code = receipt.error;
      let dueAt = new Date(Date.now() + 30_000);
      if (providerState === 'pending') {
        if (receipt.deadline <= new Date() || !groups) {
          providerState = 'expired'; groups = undefined; code = 'PROVIDER_CLEANUP_EXPIRED';
        } else {
          // Stop every known channel before revoking any grant (revocation can affect all project clients).
          const stopGroup = groups?.find(group => group.stopped < group.channels.length);
          const group = stopGroup || groups?.find(group => !group.revoked);
          if (!group) { providerState = attention ? 'failed' : 'complete'; groups = undefined; }
          else {
            try {
              const knownIdentity = /^[a-f0-9]{64}$/.test(group.quotaIdentity);
              const checkGrant = async () => {
                await check();
                if (knownIdentity && !await this.grants.findOne({ _id: group.quotaIdentity, receipts: id, blockedUntil: { $gt: new Date() } }))
                  throw new Error('ACCOUNT_CLEANUP_FENCED');
              };
              if (stopGroup) {
                const channel = group.channels[group.stopped];
                if (!channel.expiresAt || channel.expiresAt > new Date()) await provider.stop(group, channel, checkGrant);
                await check(); group.stopped++;
              } else {
                await checkGrant();
                const reused = await this.connection.db!.collection('calendar_connections').findOne({
                  userId: { $ne: receipt.ownerId }, quotaIdentity: group.quotaIdentity, status: { $ne: 'disconnected' },
                }, { projection: { _id: 1 } });
                if (!knownIdentity || reused) {
                  attention = true; code = reused ? 'GOOGLE_GRANT_REUSED' : 'GOOGLE_GRANT_IDENTITY_UNVERIFIED';
                } else { await provider.revoke(group, checkGrant); await checkGrant(); }
                group.revoked = true;
              }
              group.attempts = 0;
              dueAt = new Date();
              if (groups!.every(item => item.stopped === item.channels.length && item.revoked)) {
                providerState = attention ? 'failed' : 'complete'; groups = undefined;
              }
            } catch (error) {
              await check(); // A lost singleton/lease never records provider progress.
              group.attempts++;
              const reported = error instanceof Error && 'code' in error ? String((error as Error & { code: unknown }).code) : '';
              code = /^[A-Z_]{1,60}$/.test(reported) ? reported : 'PROVIDER_CLEANUP_UNAVAILABLE';
              if (group.attempts >= ACCOUNT_CLEANUP_ATTEMPTS) {
                // Still attempt revocation after unconfirmed stop; preserve an attention outcome.
                attention = true; group.attempts = 0;
                if (stopGroup) group.stopped = group.channels.length;
                else group.revoked = true;
                dueAt = new Date();
              } else {
                const reportedFloor = error && typeof error === 'object' && 'retryAfterMs' in error ? Number(error.retryAfterMs) : 0;
                const floor = Number.isFinite(reportedFloor) ? Math.max(0, reportedFloor) : 0;
                dueAt = new Date(Math.min(+receipt.deadline, Date.now() + Math.max(floor, retryDelays[group.attempts - 1])));
              }
            }
          }
        }
      }
      // Auth already fenced these rows. Keep metadata until CloudJobsService finishes active writers/handlers.
      const db = this.connection.db!;
      const pending = await db.collection('document_jobs').countDocuments({ ownerId: receipt.ownerId, $or: [
        { state: { $ne: 'deleted' } }, { cleanupPending: true }, { reserved: true }, { leaseUntil: { $gt: new Date() } },
      ] }, { limit: 1 });
      let physicalPending = pending > 0;
      if (!physicalPending) {
        await check();
        const files = await db.collection('document_inputs.files').find({ 'metadata.ownerId': receipt.ownerId }).limit(10).toArray();
        const bucket = new mongo.GridFSBucket(db, { bucketName: 'document_inputs' });
        for (const file of files) { await check(); await bucket.delete(file._id); }
        physicalPending = await db.collection('document_inputs.files').countDocuments({ 'metadata.ownerId': receipt.ownerId }, { limit: 1 }) > 0;
        if (!physicalPending) {
          await check();
          await db.collection<{ _id: string }>('document_job_quotas').deleteOne({ _id: receipt.ownerId });
          await db.collection('document_jobs').deleteMany({ ownerId: receipt.ownerId, state: 'deleted',
            cleanupPending: { $ne: true }, reserved: { $ne: true } });
        }
      }
      await check();
      const finished = !physicalPending && providerState !== 'pending';
      await this.connection.transaction(async session => {
        const changed = await this.receipts.updateOne(live(), { $set: { provider: providerState, providerAttention: attention,
          state: finished ? ['failed', 'expired'].includes(providerState) ? 'attention' : 'complete' : 'pending',
          dueAt, ...(code && (attention || providerState !== 'complete') ? { error: code } : {}),
          ...(finished ? { finishedAt: new Date(), purgeAt: new Date(Date.now() + 30 * DAY) } : {}) },
        $unset: { lease: '', leaseUntil: '', ...(!attention && providerState === 'complete' ? { error: '' } : {}) } }, { session });
        if (!changed.matchedCount) return;
        if (groups) await this.payloads.updateOne({ _id: id, expiresAt: { $gt: new Date() } }, { $set: { groups } }, { session });
        else {
          await this.payloads.deleteOne({ _id: id }, { session });
          const held = await this.grants.find({ receipts: id }, { session, projection: { _id: 1 } }).toArray();
          await this.grants.updateMany({ receipts: id }, { $pull: { receipts: id }, $inc: { version: 1 } }, { session });
          // Bounded grace for provider propagation; not a promise about Google's completion latency.
          await this.grants.updateMany({ _id: { $in: held.map(grant => grant._id) }, receipts: { $size: 0 }, blockedUntil: { $gt: new Date() } },
            { $min: { blockedUntil: new Date(Date.now() + 60_000) } }, { session });
        }
      });
    } catch {
      // Leave durable work pending after storage/provider failures; another owner can still progress.
      await this.receipts.updateOne(live(), { $set: { dueAt: new Date(Date.now() + 30_000) }, $unset: { lease: '', leaseUntil: '' } }).catch(() => undefined);
    }
  }
}
