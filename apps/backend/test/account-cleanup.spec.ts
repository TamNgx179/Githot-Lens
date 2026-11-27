import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mongo as mongodb } from 'mongoose';
import request from 'supertest';
import { Queue, Worker } from 'bullmq';
import { AppModule } from '../src/app.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { AccountCleanupService, type CleanupProvider } from '../src/features/account-cleanup/account-cleanup.service.js';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import { CalendarService } from '../src/features/calendar/calendar.service.js';
import { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../src/features/calendar/calendar.worker.js';
import { GoogleCalendarTransport } from '../src/features/calendar/google-calendar.transport.js';
import { CalendarFailure } from '../src/features/calendar/calendar.policy.js';
import { CloudJobsService } from '../src/features/document-jobs/cloud-jobs.service.js';
import { CalendarAccountCleanupProvider } from '../src/features/account-cleanup/calendar-cleanup.provider.js';

const password = 'Synthetic-cleanup-password-2026!';
const waitFor = async (condition: () => Promise<boolean>, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error('Synthetic cleanup condition did not complete');
};
const barrier = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };
describe('Part5 account cleanup HTTP and worker with real Mongo replica set and Redis', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, cleanup: AccountCleanupService, calendar: CalendarService, quota: CalendarQuota, cloud: CloudJobsService;
  let runtime: ReturnType<typeof configureApp>, worker: CalendarWorkerRuntime | undefined;
  const calls: { path: string; method: string }[] = [];
  let hold: ReturnType<typeof barrier> | undefined, active = 0, maximum = 0, revokes = 0;
  const config = Object.assign(new CalendarConfig(), { enabled: true, clientId: 'synthetic-client', clientSecret: 'synthetic-secret',
    key: randomBytes(32).toString('hex'), redisUrl: process.env.CALENDAR_TEST_REDIS_URL || '', webhookUrl: '', projectPerMinute: 10000, connectionPerMinute: 1000 });
  const transport = {
    async exchange() { return { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresAt: Date.now() + 3600000 }; },
    async call(_owner: string, _token: string, path: string, method = 'GET'): Promise<any> { calls.push({ path, method }); return path === 'users/me/calendarList/primary' ? { id: 'synthetic-shared@lens.example' } : { items: [], nextSyncToken: 'synthetic-cursor' }; },
    async token() { return { access_token: 'synthetic-access' }; },
    async revoke(_token: string) { revokes++; active++; maximum = Math.max(maximum, active); try { await hold?.promise; } finally { active--; } },
  };
  beforeAll(async () => {
    if (!process.env.CALENDAR_TEST_REDIS_URL || process.env.CALENDAR_TEST_ISOLATED !== 'true') throw new Error('Use the isolated backend runner.');
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const auth = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_account_cleanup'), jwtSecret: randomBytes(48).toString('base64url') });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(auth)
      .overrideProvider(CalendarConfig).useValue(config).overrideProvider(GoogleCalendarTransport).useValue(transport).compile();
    app = module.createNestApplication({ logger: false }); runtime = configureApp(app, auth); await app.init();
    cleanup = app.get(AccountCleanupService); calendar = app.get(CalendarService); quota = app.get(CalendarQuota); cloud = app.get(CloudJobsService);
  });
  afterAll(async () => { hold?.resolve(); await worker?.stop(); await app?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    hold?.resolve(); await worker?.stop(); worker = undefined; hold = undefined;
    active = maximum = revokes = 0; calls.length = 0; Object.assign(config, { enabled: true });
    for (const name of ['account_cleanup', 'account_cleanup_payloads', 'calendar_grant_cleanup', 'calendar_connections', 'calendar_jobs', 'calendar_cache',
      'calendar_channels', 'document_jobs', 'document_job_quotas', 'document_inputs.files', 'document_inputs.chunks', 'document_job_completions'])
      await cleanup.connection.db!.collection(name).deleteMany({});
    await (await quota.connect()).flushdb(); await runtime.authRateLimitStore.resetAll();
  });
  const account = async () => (await request(app.getHttpServer()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: 'cleanup-' + randomUUID() + '@example.invalid', password }).expect(201)).body;
  const remove = (a: any, body: Record<string, unknown> = {}) => request(app.getHttpServer()).delete('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).send(body);
  async function grant(a: any, channels = 1) {
    const credentials = config.encrypt({ accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresAt: Date.now() + 3600000 });
    await calendar.connections.create({ userId: a.user.id, status: 'connected', generation: 7, calendarId: 'synthetic-calendar', credentials,
      quotaIdentity: createHash('sha256').update(a.user.id).digest('hex') });
    for (let i = 0; i < channels; i++) await cleanup.connection.db!.collection('calendar_channels').insertOne({
      _id: randomUUID() as any, userId: a.user.id, generation: 7, resourceId: 'synthetic-resource-' + i, expiresAt: new Date(Date.now() + 3600000), active: true,
    });
    return credentials;
  }
  const due = (id: string) => cleanup.receipts.updateOne({ _id: id }, { $set: { dueAt: new Date(0) } });
  const provider: CleanupProvider = { async stop() {}, async revoke() {} };
  const run = async (id: string, boundary: CleanupProvider = provider, service = cleanup) => { await due(id); await service.process(id, boundary, async () => {}); };
  const start = async () => { worker = new CalendarWorkerRuntime(calendar, quota, undefined, cloud, cleanup); expect(await worker.start()).toBe(true); };

  it('atomically revokes the owner, preserves another owner and snapshots encrypted material outside the receipt', async () => {
    const a = await account(), b = await account(), encrypted = await grant(a); await grant(b);
    const response = await remove(a).expect(200), id = response.body.cleanup.id;
    expect(response.body.cleanup.state).toBe('pending');
    expect(await calendar.connections.countDocuments({ userId: a.user.id })).toBe(0);
    expect(await calendar.connections.countDocuments({ userId: b.user.id })).toBe(1);
    expect((await cleanup.payloads.findOne({ _id: id }))?.groups[0].credentials).toBe(encrypted);
    expect(JSON.stringify(await cleanup.receipts.findOne({ _id: id }))).not.toMatch(/credentials|synthetic-access|synthetic-refresh/);
    await request(app.getHttpServer()).get('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).expect(401);
    await request(app.getHttpServer()).get('/v1/users/me').auth(b.accessToken, { type: 'bearer' }).expect(200);
    await remove(a).expect(401); expect(await cleanup.receipts.countDocuments()).toBe(1);
    expect(await cleanup.payloads.indexes()).toEqual(expect.arrayContaining([expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 })]));
  });

  it('denies missing session, invalid explicit legacy proof and forged owner without queuing or calling a provider', async () => {
    const a = await account(), b = await account(); await grant(a);
    await request(app.getHttpServer()).delete('/v1/users/me').send({ currentPassword: password }).expect(401);
    await remove(a, { currentPassword: 'wrong' }).expect(401);
    await remove(a, { currentPassword: password, userId: b.user.id } as any).expect(400);
    expect(await cleanup.receipts.countDocuments()).toBe(0); expect(await cleanup.payloads.countDocuments()).toBe(0);
    expect(revokes).toBe(0); expect(calls).toHaveLength(0); expect(await calendar.connections.countDocuments()).toBe(1);
  });

  it('rolls back the receipt and encrypted snapshot with an aborted owner transaction', async () => {
    const a = await account(); await grant(a);
    await expect(cleanup.connection.transaction(async session => { await cleanup.enqueue(a.user.id, session); throw new Error('synthetic abort'); })).rejects.toThrow('synthetic abort');
    expect(await cleanup.receipts.countDocuments()).toBe(0); expect(await cleanup.payloads.countDocuments()).toBe(0);
    expect(await calendar.connections.countDocuments()).toBe(1);
  });

  it('stops all current and pending-disconnect channels before any revoke and erases the payload on completion', async () => {
    const a = await account(); const encrypted = await grant(a, 2);
    await calendar.jobs.create({ _id: randomUUID(), userId: a.user.id, generation: 6, calendarId: 'old',
      kind: 'disconnect-cleanup', state: 'pending', payload: { credentials: encrypted, channels: [{ id: 'previous-channel', resourceId: 'previous-resource' }] },
      dueAt: new Date(), deadline: new Date(Date.now() + 3600000) });
    const id = (await remove(a).expect(200)).body.cleanup.id, order: string[] = [];
    const boundary: CleanupProvider = { async stop(_g, c) { order.push('stop:' + c.id); }, async revoke() { order.push('revoke'); } };
    for (let i = 0; i < 5; i++) await run(id, boundary);
    expect(order).toHaveLength(4); expect(order.at(-1)).toBe('revoke');
    expect(order.filter(value => value.startsWith('stop:'))).toHaveLength(3);
    expect((await cleanup.receipts.findOne({ _id: id }))?.state).toBe('complete'); expect(await cleanup.payloads.countDocuments()).toBe(0);
    await run(id, boundary); expect(order).toHaveLength(4);
  });

  it('resumes one-step progress after a new service instance without replaying a completed channel stop', async () => {
    const a = await account(); await grant(a, 1);
    const id = (await remove(a).expect(200)).body.cleanup.id, order: string[] = [];
    const boundary: CleanupProvider = { async stop() { order.push('stop'); }, async revoke() { order.push('revoke'); } };
    await run(id, boundary);
    const restarted = new AccountCleanupService(cleanup.connection); await run(id, boundary, restarted);
    expect(order).toEqual(['stop', 'revoke']); expect((await cleanup.receipts.findOne({ _id: id }))?.state).toBe('complete');
  });

  it('bounds failed channel attempts, still attempts revoke, records attention and clears encrypted material', async () => {
    const a = await account(); await grant(a);
    const id = (await remove(a).expect(200)).body.cleanup.id; let attempts = 0, revoke = 0;
    const unavailable: CleanupProvider = { async stop() { attempts++; throw new CalendarFailure('PROVIDER_TEMPORARY'); }, async revoke() { revoke++; } };
    for (let i = 0; i < 7; i++) await run(id, unavailable);
    expect(attempts).toBe(5); expect(revoke).toBe(1); expect(await cleanup.payloads.countDocuments()).toBe(0);
    expect(await cleanup.receipts.findOne({ _id: id })).toMatchObject({ state: 'attention', provider: 'failed', providerAttention: true });
  });

  it('treats missing or expired provider material as unconfirmed, never completed or reconstructed', async () => {
    const a = await account(); await grant(a); const id = (await remove(a).expect(200)).body.cleanup.id;
    await cleanup.payloads.updateOne({ _id: id }, { $set: { expiresAt: new Date(0) } });
    await run(id);
    expect(await cleanup.receipts.findOne({ _id: id })).toMatchObject({ state: 'attention', provider: 'expired' });
    expect(await cleanup.payloads.countDocuments()).toBe(0); expect(revokes).toBe(0);
  });

  it('waits for document uploads then erases GridFS and quota before declaring physical cleanup complete', async () => {
    const a = await account(), id = randomUUID(), blobId = new mongodb.ObjectId();
    await cloud.jobs.insertOne({ _id: id, ownerId: a.user.id, manifest: { clientRequestId: randomUUID(), files: [] } as any,
      kind: 'document.process', state: 'uploading', accepted: false, generation: 0, stateVersion: 0,
      inputs: {}, uploads: { part: { token: 'synthetic-ticket', blobId: String(blobId), until: new Date(Date.now() + 60000) } },
      reserved: true, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000), deadline: new Date(Date.now() + 3600000),
      purgeAt: new Date(Date.now() + 3600000), quotaDay: 'synthetic-day' });
    await cloud.quotas.insertOne({ _id: a.user.id, day: 'synthetic-day', used: 1, pending: id });
    await new Promise<void>((resolve, reject) => {
      const stream = cloud.bucket.openUploadStreamWithId(blobId, 'synthetic', { metadata: { ownerId: a.user.id, jobId: id } });
      stream.once('finish', resolve); stream.once('error', reject); stream.end('synthetic private text');
    });
    const receipt = (await remove(a).expect(200)).body.cleanup.id;
    expect((await cloud.jobs.findOne({ _id: id }))?.purgeAt).toBeUndefined();
    await run(receipt); expect((await cleanup.receipts.findOne({ _id: receipt }))?.state).toBe('pending');
    expect(await cleanup.connection.db!.collection('document_inputs.files').countDocuments()).toBe(1);
    await cloud.jobs.updateOne({ _id: id }, { $set: { 'uploads.part.until': new Date(0) } }); await cloud.sweep(); await run(receipt);
    expect((await cleanup.receipts.findOne({ _id: receipt }))?.state).toBe('complete');
    expect(await cloud.quotas.countDocuments({ _id: a.user.id })).toBe(0);
    expect(await cloud.jobs.countDocuments({ ownerId: a.user.id })).toBe(0);
    expect(await cleanup.connection.db!.collection('document_inputs.chunks').countDocuments()).toBe(0);
  });

  it('a failed owner does not prevent another owner without Calendar data from completing', async () => {
    const a = await account(), b = await account(); await grant(a);
    const ra = (await remove(a).expect(200)).body.cleanup.id, rb = (await remove(b).expect(200)).body.cleanup.id;
    await run(ra, { async stop() { throw new CalendarFailure('PROVIDER_TEMPORARY'); }, async revoke() {} });
    await run(rb);
    expect((await cleanup.receipts.findOne({ _id: ra }))?.state).toBe('pending');
    expect((await cleanup.receipts.findOne({ _id: rb }))?.state).toBe('complete');
  });

  it('uses the real shared queue with maximum three active cleanups and rejects a second consumer', async () => {
    hold = barrier();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { const a = await account(); await grant(a, 0); ids.push((await remove(a).expect(200)).body.cleanup.id); }
    await start();
    const other = new CalendarWorkerRuntime(calendar, quota, undefined, cloud, cleanup);
    expect(await other.start()).toBe(false); await other.stop();
    try {
      await waitFor(async () => active === 3);
      expect(maximum).toBe(3); expect(revokes).toBe(3);
    } finally { hold.resolve(); }
    await waitFor(async () => await cleanup.receipts.countDocuments({ _id: { $in: ids }, state: 'complete' }) === 4);
    expect(maximum).toBe(3); expect(revokes).toBe(4); expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  });

  it('lease loss after an accepted provider effect cannot publish progress under the old worker', async () => {
    const a = await account(); await grant(a, 0); const id = (await remove(a).expect(200)).body.cleanup.id;
    hold = barrier(); await start(); await waitFor(async () => active === 1);
    await (await quota.connect()).del('lens-worker:singleton'); hold.resolve();
    await waitFor(async () => active === 0);
    await worker!.stop(); worker = undefined;
    expect((await cleanup.receipts.findOne({ _id: id }))?.state).toBe('pending');
    expect(await cleanup.payloads.countDocuments()).toBe(1);
    await cleanup.receipts.updateOne({ _id: id }, { $set: { leaseUntil: new Date(0), dueAt: new Date(0) } });
    hold = undefined; await start(); await waitFor(async () => (await cleanup.receipts.findOne({ _id: id }))?.state === 'complete');
    expect(revokes).toBe(2);
  });

  it('re-dispatches a cleanup whose queued run failed before taking the lease', async () => {
    const a = await account(); const id = (await remove(a).expect(200)).body.cleanup.id;
    const url = new URL(process.env.CALENDAR_TEST_REDIS_URL!), connection = { host: url.hostname, port: Number(url.port) };
    const queue = new Queue('account-cleanup-redispatch', { connection });
    // Fails like the shared worker does on WORKER_UNHEALTHY / WORKER_LEASE_LOST: before process() leases.
    const failing = new Worker(queue.name, async () => { throw new Error('WORKER_LEASE_LOST'); }, { connection });
    try {
      await cleanup.dispatch(queue);
      await waitFor(async () => await queue.getFailedCount() === 1);
      await failing.close();
      expect(await cleanup.receipts.findOne({ _id: id })).toMatchObject({ state: 'pending', runCount: 0 });
      await cleanup.dispatch(queue);
      const counts = await queue.getJobCounts('waiting', 'prioritized', 'failed');
      expect(counts.waiting + counts.prioritized).toBe(1);
      // Still deduplicated while that run is queued.
      await cleanup.dispatch(queue);
      const again = await queue.getJobCounts('waiting', 'prioritized');
      expect(again.waiting + again.prioritized).toBe(1);
    } finally { await failing.close(); await queue.obliterate({ force: true }); await queue.close(); }
  });

  it('processes physical-only account cleanup when Calendar admission is disabled', async () => {
    const a = await account(), id = (await remove(a).expect(200)).body.cleanup.id;
    Object.assign(config, { enabled: false }); await start();
    await waitFor(async () => (await cleanup.receipts.findOne({ _id: id }))?.state === 'complete');
    expect(revokes).toBe(0);
  });

  it('already-gone channels are idempotent and provider cleanup never calls an event DELETE', async () => {
    const boundary = new CalendarAccountCleanupProvider(config, {
      call: async (_owner: string, _token: string, path: string, method: string) => { calls.push({ path, method }); throw new CalendarFailure('EVENT_GONE', 404); },
      revoke: transport.revoke,
    } as unknown as GoogleCalendarTransport);
    const a = await account(); await grant(a); const id = (await remove(a).expect(200)).body.cleanup.id;
    await run(id, boundary); await run(id, boundary);
    expect(calls).toEqual([{ path: 'channels/stop', method: 'POST' }]); expect(revokes).toBe(1);
    expect((await cleanup.receipts.findOne({ _id: id }))?.state).toBe('complete');
  });
  it('does not revoke a shared Google grant still used by another active Lens owner', async () => {
    const a = await account(), b = await account(); await grant(a,0); await grant(b,0);
    const identity=createHash('sha256').update('shared-owner').digest('hex');
    await calendar.connections.updateMany({userId:{$in:[a.user.id,b.user.id]}},{$set:{quotaIdentity:identity}});
    const retained=await calendar.connections.findOne({userId:b.user.id}).select('+credentials').lean();
    const id=(await remove(a).expect(200)).body.cleanup.id;
    await run(id,new CalendarAccountCleanupProvider(config,transport as unknown as GoogleCalendarTransport));
    expect(revokes).toBe(0);expect(await cleanup.receipts.findOne({_id:id})).toMatchObject({state:'attention',error:'GOOGLE_GRANT_REUSED'});
    expect(await calendar.connections.findOne({userId:b.user.id}).select('+credentials').lean()).toEqual(retained);
    expect(await cleanup.payloads.countDocuments()).toBe(0);
  });
  it('blocks publishing a new Google connection during an old revoke and permits a fresh exchange after grace', async () => {
    const a=await account(), b=await account();await grant(a,0);
    const identity=createHash('sha256').update('synthetic-shared@lens.example').digest('hex');
    await calendar.connections.updateOne({userId:a.user.id},{$set:{quotaIdentity:identity}});
    const id=(await remove(a).expect(200)).body.cleanup.id,entered=barrier(),release=barrier();
    const processing=run(id,{async stop(){},async revoke(){entered.resolve();await release.promise;}});await entered.promise;
    const connect=async()=>{
      const begin=await request(app.getHttpServer()).post('/v1/calendar/connections/start').auth(b.accessToken,{type:'bearer'}).send({}).expect(201);
      return request(app.getHttpServer()).post('/v1/calendar/connections/exchange').auth(b.accessToken,{type:'bearer'})
        .send({attemptId:begin.body.attemptId,serverAuthCode:'synthetic-new-code',consent:true});
    };
    try{const blocked=await connect();expect(blocked.status).toBe(409);expect(blocked.body.code).toBe('CALENDAR_CLEANUP_PENDING');
      expect(await calendar.connections.countDocuments({userId:b.user.id})).toBe(0);
    }finally{release.resolve();await processing;}
    await cleanup.grants.updateOne({_id:identity},{$set:{blockedUntil:new Date(0)}});
    expect((await connect()).status).toBe(201);expect(await calendar.connections.countDocuments({userId:b.user.id,status:'connected'})).toBe(1);
  });
  it('does not guess a legacy Google identity when deciding whether project-wide revoke is safe', async () => {
    const a=await account();await grant(a,0);await calendar.connections.updateOne({userId:a.user.id},{$unset:{quotaIdentity:1}});
    const id=(await remove(a).expect(200)).body.cleanup.id;
    await run(id,new CalendarAccountCleanupProvider(config,transport as unknown as GoogleCalendarTransport));
    expect(revokes).toBe(0);expect(await cleanup.receipts.findOne({_id:id})).toMatchObject({state:'attention',error:'GOOGLE_GRANT_IDENTITY_UNVERIFIED'});
  });
  it.each([300000,48*3600000])('respects Retry-After=%s without keeping cleanup material beyond the deadline', async floor=>{
    const a=await account();await grant(a);const id=(await remove(a).expect(200)).body.cleanup.id,start=Date.now();
    await run(id,{async stop(){throw new CalendarFailure('RATE_LIMITED',429,floor);},async revoke(){}});
    const receipt=await cleanup.receipts.findOne({_id:id});
    expect(+receipt!.dueAt).toBeGreaterThanOrEqual(Math.min(start+floor,+receipt!.deadline));
    expect(+receipt!.dueAt).toBeLessThanOrEqual(+receipt!.deadline);
  });
});
