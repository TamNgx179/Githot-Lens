import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { CalendarService, toCalendarView } from './calendar.service.js';
import { CalendarQuota } from './calendar.quota.js';
import { CalendarFailure, recoveryDelay, reconcileDelay, retryable } from './calendar.policy.js';
import type { CalendarConnection, CalendarJob } from './calendar.persistence.js';
import { CalendarWebhook } from './calendar.webhook.js';
import { Redis } from 'ioredis';
import type { CloudJobsService } from '../document-jobs/cloud-jobs.service.js';
import type { AccountCleanupService } from '../account-cleanup/account-cleanup.service.js';
import { CalendarAccountCleanupProvider } from '../account-cleanup/calendar-cleanup.provider.js';

const singletonKey = 'lens-worker:singleton';
const release = "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end";
const renew = "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('PEXPIRE',KEYS[1],45000) else return 0 end";

/** Only this process creates a consumer. API writes a Mongo outbox/job, never consumes. */
export class CalendarWorkerRuntime {
  private readonly owner = randomUUID();
  private queue?: Queue; private consumer?: Worker; private heartbeat?: ReturnType<typeof setInterval>;
  private scheduler?: ReturnType<typeof setInterval>; private stopped = false; private ticking = false;
  private cloudScheduler?: ReturnType<typeof setInterval>;
  private taskScheduler?: ReturnType<typeof setInterval>; private dispatchingTasks = false;
  private cloudRedis?: Redis;
  private readonly active = new Map<string, number>();
  private maintenanceAt = Date.now();
  get progress() { return { running: !this.stopped && !!this.consumer?.isRunning() && !this.cloud?.poisoned,
    purposes: this.cloud?.handlers.purposes() ?? [],
    oldestMs: this.active.size ? Date.now() - Math.min(...this.active.values()) : 0, maintenanceAgeMs: Date.now() - this.maintenanceAt }; }
  constructor(private readonly calendar: CalendarService, private readonly quota: CalendarQuota, private readonly webhook?: CalendarWebhook,
    private readonly cloud?: CloudJobsService, private readonly accountCleanup?: AccountCleanupService) {}
  private async redis() {
    if (this.calendar.config.ready()) return this.quota.connect();
    if (!this.cloudRedis) {
      this.cloudRedis = new Redis(this.calendar.config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
      this.cloudRedis.on('error', () => undefined);
      if (this.cloudRedis.status !== 'ready') await new Promise<void>((resolve, reject) => {
        this.cloudRedis!.once('ready', resolve); this.cloudRedis!.once('error', reject);
      });
    }
    return this.cloudRedis;
  }
  async start() {
    if (!this.calendar.config.ready() && ((!this.cloud && !this.accountCleanup) || !this.calendar.config.redisUrl)) return false;
    let uri: URL;
    try { uri = new URL(this.calendar.config.redisUrl); if (!['redis:', 'rediss:'].includes(uri.protocol)) return false; }
    catch { return false; }
    const redis = await this.redis().catch(() => { this.cloudRedis?.disconnect(); return null; });
    if (!redis) return false;
    if (!await redis.set(singletonKey, this.owner, 'PX', 45000, 'NX')) return false;
    const connection = { host: uri.hostname, port: Number(uri.port || 6379), username: uri.username || undefined,
      password: uri.password || undefined, db: Number(uri.pathname.slice(1) || 0), ...(uri.protocol === 'rediss:' ? { tls: {} } : {}) };
    this.queue = new Queue('lens-jobs', { connection });
    await this.queue.setGlobalConcurrency(3);
    this.consumer = new Worker('lens-jobs', async queued => {
      if (this.stopped || this.cloud?.poisoned) throw new Error('WORKER_UNHEALTHY');
      const receipt = randomUUID(); this.active.set(receipt, Date.now());
      try {
      // Unsupported team handlers fail visibly; do not pretend document/push jobs have run.
      if (queued.name === 'calendar') {
        if (!this.calendar.config.ready()) throw new Error('CALENDAR_NOT_CONFIGURED');
        await this.process(String(queued.data.id));
      } else if (queued.name === 'account.cleanup' && this.accountCleanup) {
        await this.accountCleanup.process(String(queued.data.id), new CalendarAccountCleanupProvider(this.calendar.config, this.calendar.google), () => this.assertOwner());
      } else if (this.cloud && ['document.process', 'rag.index'].includes(queued.name)) await this.cloud.process(String(queued.data.id), () => this.assertOwner(), queued.data);
      else {
        const task = this.calendar.workerTasks.find(item => item.name === queued.name);
        if (!task) throw new Error('UNSUPPORTED_JOB_KIND');
        await task.process(String(queued.data.id), () => this.assertOwner());
      }
      } finally { this.active.delete(receipt); }
    }, { connection, concurrency: 3, lockDuration: 60000, maxStalledCount: 1 });
    this.consumer.on('error', () => { /* Error details may contain connection URLs. */ });
    this.heartbeat = setInterval(() => { void redis.eval(renew, 1, singletonKey, this.owner).then(async result => {
      if (!result) await this.stop();
      else if (this.progress.running) await redis.set('lens-worker:health', JSON.stringify({ owner: this.owner, at: Date.now(), ...this.progress }), 'PX', 30_000);
    }).catch(() => this.stop()); }, 15000);
    this.scheduler = setInterval(() => { void this.tick().catch(() => undefined); }, 60000);
    if (this.cloud || this.accountCleanup) this.cloudScheduler = setInterval(() => { void this.assertOwner().then(async () => {
      if (this.cloud) await this.cloud.dispatch(this.queue!);
      if (this.accountCleanup) await this.accountCleanup.dispatch(this.queue!);
    }).catch(() => undefined); }, 1000);
    if (this.calendar.workerTasks.length) this.taskScheduler = setInterval(() => { void this.dispatchTasks().catch(() => undefined); }, 1000);
    await this.consumer.waitUntilReady();
    await this.tick();
    if (this.progress.running) await redis.set('lens-worker:health', JSON.stringify({ owner: this.owner, at: Date.now(), ...this.progress }), 'PX', 30_000);
    return true;
  }
  /** Separate from cloud and cleanup dispatch, so a failure on either side cannot stop the other. */
  private async dispatchTasks() {
    if (this.dispatchingTasks) return; this.dispatchingTasks = true;
    try { await this.assertOwner(); for (const task of this.calendar.workerTasks) await task.dispatch(this.queue!); }
    finally { this.dispatchingTasks = false; }
  }
  async assertOwner() {
    if (this.stopped || await (await this.redis()).get(singletonKey) !== this.owner) throw new CalendarFailure('WORKER_LEASE_LOST');
  }
  async tick() {
    if (this.ticking || this.stopped) return; this.ticking = true;
    try {
      await this.assertOwner();
      if (this.cloud) await this.cloud.dispatch(this.queue!);
      if (this.accountCleanup) await this.accountCleanup.dispatch(this.queue!);
      if (!this.calendar.config.ready()) return;
      const now = new Date();
      await this.calendar.jobs.updateMany({ state: 'running', leaseUntil: { $lt: now } }, { $set: { state: 'pending', dueAt: now, unknown: true }, $unset: { lease: 1, leaseUntil: 1 } });
      await this.calendar.jobs.updateMany({ state: { $in: ['pending', 'waiting'] }, deadline: { $lt: now } }, { $set: { state: 'failed', error: 'DEADLINE_EXCEEDED' } });
      await this.calendar.jobs.updateMany({ kind: 'disconnect-cleanup', deadline: { $lt: now } },
        { $unset: { payload: 1 } });
      // Reconcile only due metadata. Bounded batch, oldest first; no full collection scan API polling.
      const connections = await this.calendar.connections.find({ status: 'connected', calendarId: { $exists: true }, lastSeenAt: { $gte: new Date(Date.now() - 7 * 86400000) }, nextSyncAt: { $lte: now } }).select('+syncToken').sort({ nextSyncAt: 1 }).limit(25);
      for (const c of connections) {
        await this.calendar.db.transaction(async session => {
          const exists = await this.calendar.jobs.exists({ userId: c.userId, generation: c.generation, kind: 'sync', state: { $in: ['pending', 'waiting', 'running'] } }).session(session);
          // Leave the due hint dirty while sync runs. A webhook during pagination must get another pass.
          if (exists) return;
          const changed = await this.calendar.connections.updateOne({ userId: c.userId, generation: c.generation, nextSyncAt: { $lte: now }, status: 'connected' }, { $set: { nextSyncAt: new Date(Date.now() + reconcileDelay()) } }, { session });
          if (changed.matchedCount && !exists) await this.calendar.jobs.create([this.calendar.makeJob(c, 'sync')], { session });
          if (changed.matchedCount && c.viewWindow && !await this.calendar.jobs.exists({ userId: c.userId, generation: c.generation, kind: 'view', state: { $in: ['pending', 'waiting', 'running'] } }).session(session))
            { const view = this.calendar.makeJob(c, 'view', c.viewWindow); view.dueAt = new Date(Math.max(Date.now(), c.cooldownUntil?.getTime() || 0)); await this.calendar.jobs.create([view], { session }); }
        });
      }
      if (this.calendar.config.webhookUrl && this.webhook) {
        const watchDue = await this.calendar.connections.find({ status: 'connected', calendarId: { $exists: true },
          $or: [{ watchDueAt: { $lte: now } }, { watchDueAt: { $exists: false } }] }).sort({ watchDueAt: 1 }).limit(25);
        for (const c of watchDue) {
          await this.calendar.db.transaction(async session => {
            const changed = await this.calendar.connections.updateOne({ userId: c.userId, generation: c.generation, status: 'connected' },
              { $set: { watchDueAt: new Date(Date.now() + 900000) } }, { session });
            if (changed.matchedCount && !await this.calendar.jobs.exists({ userId: c.userId, generation: c.generation, kind: 'watch', state: { $in: ['pending', 'waiting', 'running'] } }).session(session))
              await this.calendar.jobs.create([this.calendar.makeJob(c, 'watch')], { session });
          });
        }
      }
      const jobs = await this.calendar.jobs.find({ state: { $in: ['pending', 'waiting'] }, dueAt: { $lte: now }, deadline: { $gte: now } }).sort({ dueAt: 1 }).limit(50).lean();
      for (const job of jobs) {
        const queued = await this.queue!.add('calendar', { id: job._id }, { priority: 2, jobId: `${job._id}-${job.runCount}`, attempts: 1,
          removeOnComplete: { count: 500 }, removeOnFail: { count: 500 } });
        // Mongo dueAt is authoritative, including an operator/recovery bringing a retry forward.
        if (await queued.isDelayed()) await queued.promote().catch(() => undefined);
      }
      // TTL bounds orphan/staging snapshots. Owner absence is checked before any provider access.
      const stale = await this.calendar.connections.find({ lastSeenAt: { $lt: new Date(Date.now() - 90 * 86400000) }, status: { $ne: 'disconnected' } }).limit(25).lean();
      for (const c of stale) await this.calendar.disconnect(c.userId, c.generation);
    } finally { this.ticking = false; this.maintenanceAt = Date.now(); }
  }
  async process(id: string) {
    await this.assertOwner(); const lease = randomUUID(), now = new Date();
    const job = await this.calendar.jobs.findOneAndUpdate({ _id: id, state: { $in: ['pending', 'waiting'] }, dueAt: { $lte: now }, deadline: { $gte: now } },
      { $set: { state: 'running', lease, leaseUntil: new Date(Date.now() + 120000) }, $inc: { runCount: 1 } }, { returnDocument: 'after' }).select('+payload +pageToken +baseSyncToken');
    if (!job) return;
    const filter = { _id: id, lease, state: 'running' };
    const liveJob = () => ({ ...filter, leaseUntil: { $gt: new Date() } });
    const heartbeat = setInterval(() => {
      void this.assertOwner().then(async () => {
        const until = new Date(Date.now() + 120000);
        const renewed = await this.calendar.jobs.updateOne(liveJob(), { $set: { leaseUntil: until } });
        if (!renewed.matchedCount) return;
        await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease, leaseUntil: { $gt: new Date() } }, { $set: { leaseUntil: until } });
      }).catch(() => undefined);
    }, 30000);
    let c: CalendarConnection | null = null;
    try {
      if (job.kind === 'disconnect-cleanup') {
        await this.stopDisconnectedChannels(job, liveJob);
        return;
      }
      c = await this.calendar.connections.findOneAndUpdate({ userId: job.userId, generation: job.generation, calendarId: job.calendarId, status: 'connected',
        $or: [{ leaseUntil: { $lt: now } }, { leaseUntil: { $exists: false } }] },
        { $set: { lease, leaseUntil: new Date(Date.now() + 120000) } }, { returnDocument: 'after' }).select('+credentials +syncToken');
      if (!c) {
        const active = await this.calendar.connections.exists({ userId: job.userId, generation: job.generation, status: 'connected' });
        // Lease contention is not a provider quota error. Release the slot and retry briefly with jitter.
        await this.calendar.jobs.updateOne(filter, { $set: { state: active ? 'waiting' : 'cancelled', dueAt: new Date(Date.now() + 1000 + Math.floor(Math.random() * 500)) }, $unset: { lease: 1, leaseUntil: 1 } }); return;
      }
      if (!await this.calendar.users.exists({ _id: job.userId, status: 'active' })) { await this.calendar.disconnect(job.userId, job.generation); return; }
      if (c.pauseUntil && c.pauseUntil.getTime() > Date.now()) {
        await this.calendar.jobs.updateOne(filter, { $set: { state: 'waiting', dueAt: c.pauseUntil }, $unset: { lease: 1, leaseUntil: 1 } }); return;
      }
      let token = await this.calendar.access(c), refreshed401 = false;
      const call = async (path: string, method = 'GET', body?: object, etag?: string, cost = 1) => {
        await this.assertOwner();
        if (!await this.calendar.connections.exists({ userId: job.userId, generation: job.generation, lease, status: 'connected', leaseUntil: { $gt: new Date() } })) throw new CalendarFailure('CONNECTION_CHANGED');
        if (!await this.calendar.jobs.exists(liveJob())) throw new CalendarFailure('JOB_LEASE_LOST');
        try { return await this.calendar.google.call(c!.quotaIdentity || job.userId, token, path, method, body, etag, cost); }
        catch (error) {
          if (!(error instanceof CalendarFailure) || error.code !== 'RECONNECT_REQUIRED' || refreshed401) throw error;
          refreshed401 = true;
          // One refresh under the connection lease, not an SDK retry loop. A write remains journalled unknown.
          const latest = await this.calendar.current(job.userId);
          const credentials = this.calendar.config.decrypt(latest.credentials!);
          const refreshed = await this.calendar.google.token(c!.quotaIdentity || job.userId, { refresh_token: credentials.refreshToken, grant_type: 'refresh_token' });
          const encrypted = this.calendar.config.encrypt({ ...credentials, accessToken: refreshed.access_token, expiresAt: Date.now() + Number(refreshed.expires_in || 3600) * 1000 });
          const saved = await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $set: { credentials: encrypted } });
          if (!saved.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED');
          token = refreshed.access_token;
          // An explicit 401 means the write was not authorized, so one same-ID/If-Match attempt is safe.
          return this.calendar.google.call(c!.quotaIdentity || job.userId, token, path, method, body, etag, cost);
        }
      };
      const markWriteDispatched = async () => {
        const updated = await this.calendar.jobs.updateOne(liveJob(), { $set: { unknown: true } });
        if (!updated.matchedCount) throw new CalendarFailure('JOB_LEASE_LOST');
      };
      const base = `calendars/${encodeURIComponent(job.calendarId)}/events`;
      if (job.kind === 'watch') {
        if (!this.webhook) throw new CalendarFailure('WEBHOOK_UNAVAILABLE');
        const watchOwner = async () => {
          await this.assertOwner();
          if (!await this.calendar.jobs.exists({ ...filter, leaseUntil: { $gt: new Date() } })) throw new CalendarFailure('JOB_LEASE_LOST');
        };
        await this.webhook.watch(c, call, watchOwner);
        await watchOwner();
        await this.calendar.db.transaction(async session => {
          const live = await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, calendarId: job.calendarId,
            status: 'connected', lease, leaseUntil: { $gt: new Date() } }, { $inc: { generation: 0 } }, { session });
          if (!live.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED');
          const done = await this.calendar.jobs.updateOne({ ...filter, leaseUntil: { $gt: new Date() } },
            { $set: { state: 'done' }, $unset: { lease: 1, leaseUntil: 1 } }, { session });
          if (!done.matchedCount) throw new CalendarFailure('JOB_LEASE_LOST');
        });
      } else if (job.kind === 'delete') {
        let absent = false;
        try {
          const existing = await call(`${base}/${encodeURIComponent(job.eventId!)}`);
          absent = existing.status === 'cancelled';
          if (!absent && (!toCalendarView(existing, c.timezone || 'UTC')?.editable || existing.etag !== job.etag || !validMutationScope(existing, job.payload?._lens))) throw new CalendarFailure('EVENT_CONFLICT', 412);
        } catch (error) {
          if (error instanceof CalendarFailure && error.code === 'EVENT_GONE') {
            // A missing calendar can also be a 404. Confirm source permission before treating absence as success.
            const source = await call(`users/me/calendarList/${encodeURIComponent(job.calendarId)}`);
            if (source.accessRole !== 'owner') throw new CalendarFailure('PERMISSION_REQUIRED', 403);
            absent = true;
          }
          else throw error;
        }
        if (!absent) {
          await markWriteDispatched();
          try { await call(`${base}/${encodeURIComponent(job.eventId!)}?sendUpdates=all`, 'DELETE', undefined, job.etag); }
          catch (error) { if (!(error instanceof CalendarFailure && error.code === 'EVENT_GONE')) throw error; }
        }
        await this.finishDelete(job, lease);
      } else if (job.kind === 'create' || job.kind === 'edit') {
        let result: any;
        if (job.unknown || job.kind === 'edit') {
          try {
            const existing = await call(`${base}/${encodeURIComponent(job.eventId!)}`);
            if (job.kind === 'create') {
              if (!sameWrite(existing, job.payload!)) throw new CalendarFailure('EVENT_CONFLICT', 409);
              result = existing;
            } else {
              if (job.unknown && sameWrite(existing, job.payload!)) result = existing;
              else {
                if (!toCalendarView(existing, c.timezone || 'UTC')?.editable || existing.etag !== job.etag || !validMutationScope(existing, job.payload?._lens) || existing.eventLabelId && 'colorId' in job.payload!) throw new CalendarFailure('EVENT_CONFLICT', 412);
              }
            }
          } catch (error) { if (!(job.kind === 'create' && error instanceof CalendarFailure && error.code === 'EVENT_GONE')) throw error; }
        }
        if (!result) {
          // Persist unknown BEFORE dispatch: a crash after provider accepted cannot cause blind resend.
          await markWriteDispatched();
          const { _lens, ...providerPayload } = job.payload!;
          result = job.kind === 'create' ? await call(base, 'POST', { ...providerPayload, id: job.eventId }) :
            await call(`${base}/${encodeURIComponent(job.eventId!)}`, 'PATCH', providerPayload, job.etag, 3);
        }
        await this.finishWrite(job, lease, result);
      } else {
        const fields = 'nextPageToken,nextSyncToken,items(id,etag,status,summary,description,location,start,end,recurrence,recurringEventId,originalStartTime,eventType,colorId,eventLabelId,reminders)';
        const query = job.kind === 'sync' ? new URLSearchParams({ maxResults: '250', singleEvents: 'false', showDeleted: 'true',
          fields,
          ...(job.baseSyncToken ? { syncToken: job.baseSyncToken } : {}), ...(job.pageToken ? { pageToken: job.pageToken } : {}) }) :
          new URLSearchParams({ maxResults: '250', singleEvents: 'true', showDeleted: 'false',
            fields,
            timeMin: new Date(Date.parse(job.payload!.startDate) - 86400000).toISOString(),
            timeMax: new Date(Date.parse(job.payload!.endDate) + 86400000).toISOString(), ...(job.pageToken ? { pageToken: job.pageToken } : {}) });
        const page = await call(`${base}?${query}`);
        await this.checkpoint(job, lease, page);
      }
    } catch (cause) {
      const error = cause instanceof CalendarFailure ? cause : new CalendarFailure('TRANSPORT_UNAVAILABLE');
      if (error.code === 'JOB_LEASE_LOST' || !await this.calendar.jobs.exists(liveJob())) return;
      const rateDue = error.code === 'RATE_LIMITED' ? new Date(Date.now() + recoveryDelay(job.retries, error.retryAfterMs)) : null;
      // Connection admission survives a job deadline/terminal state and applies to other jobs too.
      if (rateDue && c) await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $max: { pauseUntil: rateDue } });
      if (error.code === 'CURSOR_EXPIRED' && job.kind === 'sync' && job.baseSyncToken) {
        await this.calendar.jobs.updateOne(filter, { $set: { state: 'pending', snapshot: randomUUID(), retries: 0, dueAt: new Date() }, $unset: { pageToken: 1, baseSyncToken: 1, lease: 1, leaseUntil: 1 } });
      } else if (error.code === 'EVENT_DUPLICATE' && job.kind === 'create' && job.retries < 3) {
        await this.calendar.jobs.updateOne(filter, { $set: { state: 'waiting', unknown: true, dueAt: new Date(Date.now() + recoveryDelay(job.retries)) }, $inc: { retries: 1 }, $unset: { lease: 1, leaseUntil: 1 } });
      } else if ((retryable(error.code) || error.unknown) && job.retries < 3) {
        await this.calendar.jobs.updateOne(filter, { $set: { state: 'waiting', error: error.code, dueAt: rateDue || new Date(Date.now() + recoveryDelay(job.retries, error.retryAfterMs)) }, $inc: { retries: 1 }, $unset: { lease: 1, leaseUntil: 1 } });
      } else if (job.kind === 'disconnect-cleanup') {
        await this.calendar.jobs.updateOne(liveJob(), { $set: { state: 'failed', error: error.code },
          $unset: { payload: 1, lease: 1, leaseUntil: 1 } });
      } else {
        const paused = ['QUOTA_PAUSED', 'RECONNECT_REQUIRED', 'PERMISSION_REQUIRED'].includes(error.code);
        // Close global admission before publishing paused status, not afterwards.
        if (error.code === 'QUOTA_PAUSED') await this.quota.pauseProject();
        const unknown = (Boolean(job.unknown) || error.unknown) && ['create', 'edit', 'delete'].includes(job.kind) && (retryable(error.code) || error.unknown);
        await this.calendar.db.transaction(async session => {
          await this.calendar.jobs.updateOne(filter, { $set: { state: paused ? 'paused' : unknown ? 'unknown' : 'failed', error: unknown ? 'UNKNOWN_RESULT' : error.code }, $unset: { lease: 1, leaseUntil: 1 } }, { session });
          if (c) {
            const status = error.code === 'QUOTA_PAUSED' ? 'quota_paused' : error.code === 'RECONNECT_REQUIRED' ? 'reconnect_required' : error.code === 'PERMISSION_REQUIRED' ? 'permission_required' : 'connected';
            await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $set: { status, error: error.code } }, { session });
          }
        });
      }
    } finally {
      clearInterval(heartbeat);
      await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $unset: { lease: 1, leaseUntil: 1 } });
      const next = await this.calendar.jobs.findOne({ _id: id, state: { $in: ['pending', 'waiting'] }, deadline: { $gte: new Date() } }).lean();
      if (next && this.queue && !this.stopped) await this.queue.add('calendar', { id }, { priority: 2, jobId: `${id}-${next.runCount}`, delay: Math.max(0, next.dueAt.getTime() - Date.now()), attempts: 1, removeOnComplete: { count: 500 }, removeOnFail: { count: 500 } });
      await this.calendar.dispatchViews(job.userId, job.generation);
    }
  }
  async checkpoint(job: CalendarJob, lease: string, page: any) {
    if (!Array.isArray(page.items || []) || (!page.nextPageToken && job.kind === 'sync' && !page.nextSyncToken)) throw new CalendarFailure('PROVIDER_INVALID');
    await this.assertOwner();
    await this.calendar.db.transaction(async session => {
      const live = await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $inc: { generation: 0 } }, { session });
      if (!live.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED');
      if (job.kind === 'sync' && job.baseSyncToken && !job.pageToken) {
        const c = await this.calendar.connections.findOne({ userId: job.userId, generation: job.generation }).session(session);
        if (c?.syncRevision) {
          // Copy committed metadata into the new staged revision. Delta-only snapshots lose unchanged events.
          for await (const old of this.calendar.cache.find({ userId: job.userId, generation: job.generation, kind: 'sync', snapshot: c.syncRevision }).session(session).cursor()) {
            await this.calendar.cache.updateOne({ userId: job.userId, generation: job.generation, kind: 'sync', snapshot: job.snapshot, eventId: old.eventId },
              { $set: { calendarId: job.calendarId, data: old.data, expiresAt: new Date(Date.now() + 7 * 86400000) } }, { upsert: true, session });
          }
        }
      }
      const count = await this.calendar.cache.countDocuments({ userId: job.userId, generation: job.generation, kind: job.kind, snapshot: job.snapshot }).session(session);
      const incomingIds = (page.items || []).map((event: any) => event.id).filter(Boolean);
      const existing = await this.calendar.cache.countDocuments({ userId: job.userId, generation: job.generation, kind: job.kind, snapshot: job.snapshot, eventId: { $in: incomingIds } }).session(session);
      if (count + new Set(incomingIds).size - existing > 5000) throw new CalendarFailure('CALENDAR_CACHE_LIMIT');
      for (const event of page.items || []) {
        if (!event.id) continue;
        // Tombstones remain in incremental metadata; a view is a fully rebuilt bounded snapshot.
        await this.calendar.cache.updateOne({ userId: job.userId, generation: job.generation, kind: job.kind, snapshot: job.snapshot, eventId: event.id },
          { $set: { calendarId: job.calendarId, data: safeEvent(event), expiresAt: new Date(Date.now() + 7 * 86400000) } }, { upsert: true, session });
      }
      const result = await this.calendar.jobs.updateOne({ _id: job._id, lease, state: 'running' }, { $set: { state: page.nextPageToken ? 'pending' : 'done',
        retries: 0, dueAt: new Date(), ...(page.nextPageToken ? { pageToken: page.nextPageToken } : {}) },
        $unset: { lease: 1, leaseUntil: 1, error: 1, ...(!page.nextPageToken ? { pageToken: 1 } : {}) } }, { session });
      if (!result.matchedCount) throw new CalendarFailure('JOB_LEASE_LOST');
      if (!page.nextPageToken) {
        await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease }, { $set: {
          ...(job.kind === 'sync' ? { syncToken: page.nextSyncToken, syncRevision: job.snapshot, syncLastSyncedAt: new Date() } : { viewRevision: job.snapshot, viewLastSyncedAt: new Date() }), lastSyncedAt: new Date(), error: '' } }, { session });
        await this.calendar.cache.deleteMany({ userId: job.userId, generation: job.generation, kind: job.kind, snapshot: { $ne: job.snapshot } }, { session });
        if (job.kind === 'view') {
          const latest = await this.calendar.connections.findOne({ userId: job.userId, generation: job.generation }).session(session);
          if (latest?.viewWindow && (JSON.stringify(latest.viewWindow) !== JSON.stringify(job.payload) || Boolean(latest.viewHintAt && job.createdAt && latest.viewHintAt > job.createdAt))) {
            const next = this.calendar.makeJob(latest, 'view', latest.viewWindow);
            const manualRange = JSON.stringify(latest.viewManual) === JSON.stringify(latest.viewWindow) && JSON.stringify(latest.viewWindow) !== JSON.stringify(job.payload);
            next.dueAt = new Date(Math.max(Date.now(), manualRange ? 0 : latest.cooldownUntil?.getTime() || 0));
            await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation }, { $set: { cooldownUntil: new Date(next.dueAt.getTime() + 60000) } }, { session });
            await this.calendar.jobs.create([next], { session });
          }
          await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation }, { $unset: { viewManual: 1 } }, { session });
        }
      }
    });
  }
  private async stopDisconnectedChannels(job: CalendarJob, liveJob: () => object) {
    const credentials = this.calendar.config.decrypt(job.payload!.credentials);
    const quotaOwner = job.payload!.quotaIdentity || job.userId;
    const checkLease = async () => {
      await this.assertOwner();
      if (!await this.calendar.jobs.exists(liveJob())) throw new CalendarFailure('JOB_LEASE_LOST');
    };
    let accessToken = credentials.accessToken;
    let refreshed = false;
    for (const channel of job.payload!.channels) {
      await checkLease();
      try {
        await this.calendar.google.call(quotaOwner, accessToken, 'channels/stop', 'POST', channel);
      } catch (error) {
        if (!(error instanceof CalendarFailure)) throw error;
        if (error.code === 'EVENT_GONE') continue;
        if (error.code !== 'RECONNECT_REQUIRED' || refreshed) throw error;
        refreshed = true;
        await checkLease();
        accessToken = (await this.calendar.google.token(quotaOwner,
          { refresh_token: credentials.refreshToken, grant_type: 'refresh_token' })).access_token;
        await checkLease();
        try { await this.calendar.google.call(quotaOwner, accessToken, 'channels/stop', 'POST', channel); }
        catch (retry) { if (!(retry instanceof CalendarFailure) || retry.code !== 'EVENT_GONE') throw retry; }
      }
    }
    await checkLease();
    await this.calendar.jobs.updateOne(liveJob(), { $set: { state: 'done', unknown: false },
      $unset: { payload: 1, lease: 1, leaseUntil: 1, error: 1 } });
  }
  async finishDelete(job: CalendarJob, lease: string) {
    await this.assertOwner();
    await this.calendar.db.transaction(async session => {
      const c = await this.calendar.connections.findOneAndUpdate({ userId: job.userId, generation: job.generation, calendarId: job.calendarId, status: 'connected', lease, leaseUntil: { $gt: new Date() } },
        { $set: { viewLastSyncedAt: new Date(), nextSyncAt: new Date() } }, { session, returnDocument: 'after' });
      if (!c) throw new CalendarFailure('CONNECTION_CHANGED');
      const changed = await this.calendar.jobs.updateOne({ _id: job._id, lease, state: 'running', leaseUntil: { $gt: new Date() } }, { $set: { state: 'done', unknown: false }, $unset: { lease: 1, leaseUntil: 1, error: 1 } }, { session });
      if (!changed.matchedCount) throw new CalendarFailure('JOB_LEASE_LOST');
      await this.calendar.jobs.updateMany({ userId: job.userId, generation: job.generation, kind: 'view', state: { $in: ['pending', 'waiting'] } }, { $set: { state: 'cancelled' } }, { session });
      await this.calendar.cache.deleteMany({ userId: job.userId, generation: job.generation, eventId: job.eventId }, { session });
      if (job.payload?._lens?.scope === 'series') {
        await this.calendar.cache.deleteMany({ userId: job.userId, generation: job.generation, 'data.recurringEventId': job.eventId }, { session });
      }
      if (c.viewWindow && job.payload?._lens) await this.calendar.jobs.create([this.calendar.makeJob(c, 'view', c.viewWindow)], { session });
    });
  }
  async finishWrite(job: CalendarJob, lease: string, event: any) {
    await this.assertOwner();
    await this.calendar.db.transaction(async session => {
      const c = await this.calendar.connections.findOneAndUpdate({ userId: job.userId, generation: job.generation, calendarId: job.calendarId, status: 'connected', lease, leaseUntil: { $gt: new Date() } }, { $set: { nextSyncAt: new Date() } }, { session, returnDocument: 'after' });
      if (!c) throw new CalendarFailure('CONNECTION_CHANGED');
      const changed = await this.calendar.jobs.updateOne({ _id: job._id, lease, state: 'running', leaseUntil: { $gt: new Date() } }, { $set: { state: 'done', result: safeEvent(event), unknown: false }, $unset: { lease: 1, leaseUntil: 1, error: 1 } }, { session });
      if (!changed.matchedCount) throw new CalendarFailure('JOB_LEASE_LOST');
      const revision = c.viewRevision || randomUUID();
      await this.calendar.connections.updateOne({ userId: job.userId, generation: job.generation, lease },
        { $set: { viewRevision: revision, viewLastSyncedAt: new Date() } }, { session });
      // A pre-write, partially paginated view must not later replace this confirmed event.
      await this.calendar.jobs.updateMany({ userId: job.userId, generation: job.generation, kind: 'view', state: { $in: ['pending', 'waiting'] } },
        { $set: { state: 'cancelled' } }, { session });
      if (!event.recurrence?.length) await this.calendar.cache.updateOne({ userId: job.userId, generation: job.generation, kind: 'view', snapshot: revision, eventId: event.id },
        { $set: { calendarId: job.calendarId, data: safeEvent(event), expiresAt: new Date(Date.now() + 7 * 86400000) } }, { upsert: true, session });
      if (event.recurrence?.length || job.payload?._lens) {
        await this.calendar.cache.deleteMany({ userId: job.userId, generation: job.generation, kind: 'view', 'data.recurringEventId': event.id }, { session });
        if (c.viewWindow) await this.calendar.jobs.create([this.calendar.makeJob(c, 'view', c.viewWindow)], { session });
      }
    });
  }
  async stop() {
    this.stopped = true; if (this.heartbeat) clearInterval(this.heartbeat); if (this.scheduler) clearInterval(this.scheduler);
    if (this.cloudScheduler) clearInterval(this.cloudScheduler); if (this.taskScheduler) clearInterval(this.taskScheduler);
    await this.consumer?.close(); await this.queue?.close();
    try { await (await this.redis()).eval(release, 1, singletonKey, this.owner); } catch { /* TTL expires. */ }
    this.cloudRedis?.disconnect();
  }
}
function sameWrite(event: any, payload: any) {
  const boundary = (actual: any, expected: any) => expected.date ? actual?.date === expected.date && !actual?.dateTime :
    !actual?.date && Date.parse(actual?.dateTime) === Date.parse(expected.dateTime) && (!expected.timeZone || actual?.timeZone === expected.timeZone);
  const remindersMatch = payload.reminders === undefined || (event.reminders?.useDefault === false &&
    (event.reminders.overrides ?? []).length === payload.reminders.overrides.length &&
    payload.reminders.overrides.every((expected: { method: string; minutes: number }) =>
      event.reminders.overrides.some((actual: { method: string; minutes: number }) => actual.method === expected.method && actual.minutes === expected.minutes)));
  return remindersMatch && event.summary === payload.summary && boundary(event.start, payload.start) && boundary(event.end, payload.end) &&
    (payload.recurrence === undefined || canonicalRules(event.recurrence) === canonicalRules(payload.recurrence)) &&
    (payload.colorId === undefined || (event.colorId || null) === (payload.colorId || null)) &&
    (payload.location === undefined || (event.location || '') === payload.location);
}
function canonicalRules(lines: unknown) {
  return JSON.stringify((Array.isArray(lines) ? lines : []).map(line => typeof line === 'string' ? line.replace(/^RRULE:/, '').split(';').filter(part => part !== 'INTERVAL=1' && part !== 'WKST=MO').map(part => part.startsWith('BYDAY=') ? 'BYDAY=' + part.slice(6).split(',').sort().join(',') : part).sort().join(';') : 'INVALID').sort());
}
function validMutationScope(event: any, scope: any) {
  if (event.recurringEventId) return scope?.scope === 'instance' && scope.originalStartTime === (event.originalStartTime?.dateTime || event.originalStartTime?.date);
  if (event.recurrence?.length) return scope?.scope === 'series';
  return !scope;
}
function safeEvent(event: any) {
  const safe = Object.fromEntries(['id', 'etag', 'summary', 'description', 'location', 'start', 'end', 'status', 'recurrence', 'recurringEventId', 'originalStartTime', 'eventType', 'colorId', 'eventLabelId', 'reminders'].filter(key => event[key] !== undefined).map(key => [key, event[key]]));
  for (const key of ['summary', 'description', 'location']) if (typeof safe[key] === 'string' && safe[key].length > 4000) safe[key] = safe[key].slice(0, 4000) + '…';
  return safe;
}
