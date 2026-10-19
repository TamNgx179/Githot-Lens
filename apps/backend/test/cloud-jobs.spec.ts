import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Queue, QueueEvents } from 'bullmq';
import request from 'supertest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { AppModule } from '../src/app.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { CloudJobsService } from '../src/features/document-jobs/cloud-jobs.service.js';
import { manifestFingerprint, type JobManifest } from '../src/features/document-jobs/cloud-job.contract.js';
import { DocumentJobHandlerRegistry } from '../src/features/document-jobs/job-handler.registry.js';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
import { CalendarService } from '../src/features/calendar/calendar.service.js';
import { GoogleCalendarTransport } from '../src/features/calendar/google-calendar.transport.js';
import { CalendarWebhook } from '../src/features/calendar/calendar.webhook.js';
import { CalendarWorkerRuntime } from '../src/features/calendar/calendar.worker.js';
import type { JobExecutionContext } from '../src/features/document-jobs/job-handler.contracts.js';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(test: () => Promise<boolean>, ms = 15000) {
  const deadline = Date.now() + ms;
  while (!await test()) { if (Date.now() > deadline) throw new Error('Condition did not become true'); await sleep(20); }
}
const manifest = (text = 'synthetic public text', count = 1, purpose: JobManifest['purpose'] = 'extract-text'): JobManifest => {
  const value: JobManifest = { version: 1, clientRequestId: randomUUID(), fingerprint: '', purpose, confirmed: true, consentVersion: 'synthetic-v1',
    referenceTime: new Date().toISOString(), timezone: 'UTC', files: Array.from({ length: count }, () => ({ fileId: randomUUID(), mediaType: 'text/plain',
      byteLength: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') })) };
  value.fingerprint = manifestFingerprint(value); return value;
};

describe('cloud admission + shared runtime with real Mongo replica set / isolated Redis', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, jobs: CloudJobsService, calendar: CalendarService, quota: CalendarQuota;
  let worker: CalendarWorkerRuntime | undefined, queue: Queue, events: QueueEvents;
  let hold: ((input: { text: string }, context: JobExecutionContext) => Promise<{ kind: 'extracted-text'; text: string }>) | undefined;
  let handlerCalls = 0, calendarCalls = 0, cleanupCalls = 0;
  const config = Object.assign(new CalendarConfig(), { enabled: true, clientId: 'synthetic', clientSecret: 'synthetic',
    key: randomBytes(32).toString('hex'), redisUrl: process.env.CALENDAR_TEST_REDIS_URL || '', webhookUrl: '', projectPerMinute: 10000, connectionPerMinute: 1000 });
  beforeAll(async () => {
    if (process.env.CALENDAR_TEST_ISOLATED !== 'true' || !config.redisUrl) throw new Error('Use the isolated Redis backend test runner.');
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const auth = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_cloud_test'), jwtSecret: randomBytes(48).toString('base64url') });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(auth)
      .overrideProvider(CalendarConfig).useValue(config).overrideProvider(GoogleCalendarTransport).useValue({
        async call() { calendarCalls++; await sleep(100); return { items: [], nextSyncToken: 'synthetic-cursor' }; },
      }).compile();
    app = module.createNestApplication({ logger: false }); configureApp(app, auth); await app.init();
    jobs = app.get(CloudJobsService); calendar = app.get(CalendarService); quota = app.get(CalendarQuota);
    const handlers = app.get(DocumentJobHandlerRegistry);
    for (const kind of ['document.process', 'rag.index'] as const) handlers.register({ kind, version: 1,
      parse: input => input as { text: string }, parseResult: value => value as { kind: 'extracted-text'; text: string },
      async run(input, context) { handlerCalls++; await context.assertCurrent();
        return hold ? hold(input, context) : (await sleep(100), { kind: 'extracted-text' as const, text: input.text }); }, async cleanup() { cleanupCalls++; } });
    const uri = new URL(config.redisUrl); const connection = { host: uri.hostname, port: Number(uri.port), db: 0 };
    queue = new Queue('lens-jobs', { connection }); events = new QueueEvents('lens-jobs', { connection }); await events.waitUntilReady();
  });
  afterAll(async () => { await worker?.stop(); await events?.close(); await queue?.close(); await app?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    await worker?.stop(); worker = undefined; hold = undefined; handlerCalls = 0; calendarCalls = 0; Object.assign(config, { enabled: true });
    await queue.obliterate({ force: true }); // This queue is only in this invocation's disposable Redis container.
    await jobs.jobs.deleteMany({}); await jobs.quotas.deleteMany({});
    await calendar.jobs.deleteMany({}); await calendar.connections.deleteMany({});
  });
  async function account() { return (await request(app.getHttpServer()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `cloud-${randomUUID()}@example.invalid`, password: 'Synthetic-cloud-password-2026!' }).expect(201)).body; }
  async function prepare(owner: string, input = manifest()) {
    const snapshot = await jobs.create(owner, input);
    for (const file of input.files) await jobs.upload(owner, snapshot.jobId, file.fileId, Readable.from(['synthetic public text']));
    return { snapshot, input };
  }
  it('authenticates all new HTTP routes and hides resources owned by another user', async () => {
    const a = await account(), b = await account(); const body = manifest();
    await request(app.getHttpServer()).post('/v1/document-jobs').send(body).expect(401);
    const created = (await request(app.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(body).expect(201)).body;
    for (const suffix of ['', '/result']) await request(app.getHttpServer()).get(`/v1/document-jobs/${created.jobId}${suffix}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
    await request(app.getHttpServer()).delete(`/v1/document-jobs/${created.jobId}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
    await request(app.getHttpServer()).post(`/v1/document-jobs/${created.jobId}/submit`).auth(a.accessToken, { type: 'bearer' }).expect(409);
    expect(handlerCalls).toBe(0);
  });
  it.each([
    ['extra owner', (value: any) => { value.ownerId = 'forged-owner'; }],
    ['four files', (value: any) => { value.files = Array.from({ length: 4 }, () => ({ ...value.files[0], fileId: randomUUID() })); }],
    ['oversized file', (value: any) => { value.files[0].byteLength = 25_000_001; }],
    ['duplicate file identity', (value: any) => { value.files.push({ ...value.files[0] }); }],
    ['invalid timezone', (value: any) => { value.timezone = 'not/a/timezone'; }],
  ] as const)('rejects invalid manifests before body reservation: %s', async (_name, mutate) => {
    const a = await account(); const input = manifest(); mutate(input); input.fingerprint = manifestFingerprint(input);
    await request(app.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(input).expect(400);
    expect(await jobs.quotas.findOne({ _id: a.user.id })).toBeNull();
  });
  it('streams real bytes into durable storage, rejects checksum mismatch and accepts only after submit commit', async () => {
    const a = await account(); const input = manifest(); const created = await jobs.create(a.user.id, input);
    expect(created.accepted).toBe(false);
    await expect(jobs.upload(a.user.id, created.jobId, input.files[0].fileId, Readable.from(['wrong']))).rejects.toMatchObject({ status: 422 });
    expect(await jobs.connection.db!.collection('document_inputs.chunks').countDocuments()).toBe(0);
    await request(app.getHttpServer()).put(`/v1/document-jobs/${created.jobId}/input?fileId=${input.files[0].fileId}`)
      .auth(a.accessToken, { type: 'bearer' }).set('Content-Type', 'application/octet-stream').send(Buffer.from('synthetic public text')).expect(200);
    const accepted = await jobs.submit(a.user.id, created.jobId); expect(accepted).toMatchObject({ accepted: true, state: 'dispatch_pending' });
    const record = await jobs.jobs.findOne({ _id: created.jobId }); expect(record?.outbox).toBe(true);
    expect((await jobs.create(a.user.id, input)).jobId).toBe(created.jobId);
    expect((await jobs.lookup(a.user.id, input.clientRequestId))?.jobId).toBe(created.jobId);
  });
  it('atomically reserves all files across devices, refunds abandoned uploads, and enforces five consumed files/day', async () => {
    const a = await account();
    const simultaneous = await Promise.allSettled([jobs.create(a.user.id, manifest()), jobs.create(a.user.id, manifest())]);
    expect(simultaneous.filter(value => value.status === 'fulfilled')).toHaveLength(1);
    const created = simultaneous.find(value => value.status === 'fulfilled');
    if (created?.status !== 'fulfilled') throw new Error('Missing reservation');
    await jobs.cancel(a.user.id, created.value.jobId);
    expect((await jobs.quotas.findOne({ _id: a.user.id }))?.used).toBe(0);
    for (let index = 0; index < 5; index++) {
      const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
      await jobs.process(snapshot.jobId, async () => {});
    }
    await expect(jobs.create(a.user.id, manifest())).rejects.toMatchObject({ status: 429, response: { code: 'JOB_QUOTA_EXCEEDED', retryAt: expect.any(String) } });
    expect((await jobs.quotas.findOne({ _id: a.user.id }))?.used).toBe(5);
  });
  it('blocks raw media and unregistered processors before retaining input', async () => {
    const a = await account(); const input = manifest(); input.files[0].mediaType = 'image/png'; input.fingerprint = manifestFingerprint(input);
    await expect(jobs.create(a.user.id, input)).rejects.toMatchObject({ status: 503 });
    const empty = new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry());
    await expect(empty.create(a.user.id, manifest())).rejects.toMatchObject({ status: 503 });
    expect(await jobs.jobs.countDocuments({ ownerId: a.user.id })).toBe(0);
  });
  it('fences deletion against a handler returning late and acknowledges cleanup only afterward', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    let release!: () => void; const pending = new Promise<void>(resolve => { release = resolve; });
    hold = async () => { await pending; return { kind: 'extracted-text', text: 'must never publish' }; };
    const running = jobs.process(snapshot.jobId, async () => {});
    await until(async () => handlerCalls === 1);
    expect((await jobs.remove(a.user.id, snapshot.jobId)).state).toBe('deletion_pending');
    await expect(jobs.result(a.user.id, snapshot.jobId)).rejects.toMatchObject({ status: 409 });
    release(); await running;
    await jobs.sweep();
    expect((await jobs.status(a.user.id, snapshot.jobId)).state).toBe('deleted');
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(0);
  });
  it('expires reads immediately and rescues durable outbox after a failed dispatch notification', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    const uri = new URL(config.redisUrl);
    const closed = new Queue('lens-jobs', { connection: { host: uri.hostname, port: Number(uri.port), db: 0 } });
    await closed.close();
    await expect(jobs.dispatch(closed)).rejects.toThrow();
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.outbox).toBe(true);
    // The real dispatcher must recover the committed outbox after the failed Redis notification.
    await jobs.dispatch(queue); expect(await queue.getWaitingCount() + await queue.getPrioritizedCount()).toBeGreaterThan(0);
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { expiresAt: new Date(0) } });
    await expect(jobs.result(a.user.id, snapshot.jobId)).rejects.toMatchObject({ status: 410 });
    await jobs.sweep(); expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.state).toBe('expired');
  });
  it('executes twelve mixed jobs through one real consumer with globally at most three active', async () => {
    const owners = await Promise.all(Array.from({ length: 6 }, () => account()));
    for (let index = 0; index < owners.length; index++) {
      const a = owners[index]; const { snapshot } = await prepare(a.user.id, manifest('synthetic public text', 1, index % 2 ? 'rag-index' : 'extract-text'));
      await jobs.submit(a.user.id, snapshot.jobId);
      const connection = { userId: a.user.id, generation: 1, calendarId: 'synthetic-owned', status: 'connected', timezone: 'UTC',
        credentials: config.encrypt({ accessToken: 'synthetic', refreshToken: 'synthetic', expiresAt: Date.now() + 3600000 }), nextSyncAt: new Date(Date.now() + 3600000) };
      await calendar.connections.create(connection);
      await calendar.jobs.create(calendar.makeJob(connection, 'sync'));
    }
    let max = 0, waiting = false;
    const sampler = setInterval(() => { void Promise.all([queue.getActiveCount(), queue.getPrioritizedCount()]).then(([active, queued]) => { max = Math.max(max, active); waiting ||= queued > 0; }); }, 5);
    worker = new CalendarWorkerRuntime(calendar, quota, app.get(CalendarWebhook), jobs);
    try {
      expect(await worker.start()).toBe(true);
      const other = new CalendarWorkerRuntime(calendar, quota, app.get(CalendarWebhook), jobs);
      expect(await other.start()).toBe(false); await other.stop();
      await until(async () => await jobs.jobs.countDocuments({ state: 'succeeded' }) === 6 && await calendar.jobs.countDocuments({ state: 'done' }) === 6);
      expect(handlerCalls).toBe(6); expect(calendarCalls).toBe(6); expect(waiting).toBe(true); expect(max).toBeGreaterThan(0); expect(max).toBeLessThanOrEqual(3);
    } finally { clearInterval(sampler); await worker.stop(); worker = undefined; }
  });
  it('starts the same singleton consumer for cloud without Calendar OAuth configuration', async () => {
    Object.assign(config, { enabled: false });
    worker = new CalendarWorkerRuntime(calendar, quota, app.get(CalendarWebhook), jobs);
    expect(await worker.start()).toBe(true); await worker.stop(); worker = undefined;
  });
  it('cleans derived handler artifacts when an already successful result expires, even after input cleanup', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id, manifest('synthetic public text', 1, 'rag-index'));
    await jobs.submit(a.user.id, snapshot.jobId); await jobs.process(snapshot.jobId, async () => {});
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.reserved).toBe(false);
    const before = cleanupCalls;
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { expiresAt: new Date(0) } }); await jobs.sweep();
    expect(cleanupCalls).toBe(before + 1);
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.cleanupPending).toBe(false);
    await expect(jobs.result(a.user.id, snapshot.jobId)).rejects.toMatchObject({ status: 410 });
  });
  it('fences accepted cloud work in the same transaction as confirmed account deletion', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    await request(app.getHttpServer()).delete('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).send({ currentPassword: 'Synthetic-cloud-password-2026!' }).expect(200);
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.state).toBe('deletion_pending');
    await request(app.getHttpServer()).get('/v1/document-jobs/' + snapshot.jobId).auth(a.accessToken, { type: 'bearer' }).expect(401);
    await jobs.sweep(); expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.state).toBe('deleted');
  });
  it('removes raw input even if a derived cleanup handler is unavailable, without a false deletion receipt', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    const empty = new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry());
    expect((await empty.remove(a.user.id, snapshot.jobId)).state).toBe('deletion_pending');
    expect(await jobs.connection.db!.collection('document_inputs.files').countDocuments({ 'metadata.jobId': snapshot.jobId })).toBe(0);
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.cleanupPending).toBe(true);
    await jobs.sweep(); expect((await jobs.status(a.user.id, snapshot.jobId)).state).toBe('deleted');
  });
  it('continues sweeping unrelated owners when one derived processor cleanup fails', async () => {
    const a = await account(), b = await account();
    const first = await prepare(a.user.id); await jobs.submit(a.user.id, first.snapshot.jobId);
    const second = await prepare(b.user.id); await jobs.submit(b.user.id, second.snapshot.jobId);
    await jobs.jobs.updateMany({}, { $set: { state: 'deletion_pending', cleanupPending: true } });
    const registry = new DocumentJobHandlerRegistry(); registry.register({ kind: 'document.process', version: 1,
      parse: input => input, parseResult: value => value, async run() { return {}; },
      async cleanup(context) { if (context.ownerId === a.user.id) throw new Error('SYNTHETIC_CLEANUP_FAILURE'); } });
    await new CloudJobsService(jobs.connection, registry).sweep();
    expect((await jobs.status(a.user.id, first.snapshot.jobId)).state).toBe('deletion_pending');
    expect((await jobs.status(b.user.id, second.snapshot.jobId)).state).toBe('deleted');
  });
});
