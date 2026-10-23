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
  if (purpose === 'rag-index') text = ragText(text);
  const value: JobManifest = { version: 1, clientRequestId: randomUUID(), fingerprint: '', purpose, confirmed: true, consentVersion: purpose === 'rag-index' ? 'rag-demo-v1' : 'synthetic-v1',
    referenceTime: new Date().toISOString(), timezone: 'UTC', files: Array.from({ length: count }, () => ({ fileId: randomUUID(), mediaType: 'text/plain',
      byteLength: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') })) };
  value.fingerprint = manifestFingerprint(value); return value;
};
const ragText = (text: string) => JSON.stringify({ documentId: 'synthetic-doc', version: 1, consentId: 'synthetic', chunks: [{ chunkId: 'chunk', page: 1, text, checksum: createHash('sha256').update(text).digest('hex') }] });

describe('cloud admission + shared runtime with real Mongo replica set / isolated Redis', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, jobs: CloudJobsService, calendar: CalendarService, quota: CalendarQuota;
  let worker: CalendarWorkerRuntime | undefined, queue: Queue, events: QueueEvents;
  let hold: ((input: { text: string }, context: JobExecutionContext) => Promise<{ kind: 'extracted-text'; text: string }>) | undefined;
  let handlerCalls = 0, calendarCalls = 0, cleanupCalls = 0;
  const config = Object.assign(new CalendarConfig(), { enabled: true, clientId: 'synthetic', clientSecret: 'synthetic',
    key: randomBytes(32).toString('hex'), redisUrl: process.env.CALENDAR_TEST_REDIS_URL || '', webhookUrl: '', projectPerMinute: 10000, connectionPerMinute: 1000 });
  beforeAll(async () => {
    process.env.LENS_RAG_INDEX_ENABLED = 'true';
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
        if (kind === 'rag.index') { const batch = JSON.parse(input.text); await sleep(100); return { kind: 'rag-index', documentId: batch.documentId,
          version: batch.version, chunkCount: batch.chunks.length, embeddingModel: 'synthetic:test', dimensions: 2, reused: false, expiresAt: new Date(Date.now() + 60000).toISOString() } as any; }
        return hold ? hold(input, context) : (await sleep(100), { kind: 'extracted-text' as const, text: input.text }); }, async cleanup() { cleanupCalls++; } });
    const uri = new URL(config.redisUrl); const connection = { host: uri.hostname, port: Number(uri.port), db: 0 };
    queue = new Queue('lens-jobs', { connection }); events = new QueueEvents('lens-jobs', { connection }); await events.waitUntilReady();
  });
  afterAll(async () => { delete process.env.LENS_RAG_INDEX_ENABLED; await worker?.stop(); await events?.close(); await queue?.close(); await app?.close(); await mongo?.stop(); });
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
    for (const file of input.files) await jobs.upload(owner, snapshot.jobId, file.fileId, Readable.from([input.purpose === 'rag-index' ? ragText('synthetic public text') : 'synthetic public text']));
    return { snapshot, input };
  }
  const withoutHandlers = () => new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry());
  async function waiting(owner: string, service = withoutHandlers(), purpose: JobManifest['purpose'] = 'extract-text') {
    const input = manifest('synthetic public text', 1, purpose);
    const created = await service.create(owner, input);
    await service.upload(owner, created.jobId, input.files[0].fileId, Readable.from(['synthetic public text']));
    return { service, input, snapshot: await service.submit(owner, created.jobId) };
  }
  async function emptyApplication() {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Configuration).useValue(app.get(Configuration))
      .overrideProvider(CalendarConfig).useValue(config)
      .overrideProvider(DocumentJobHandlerRegistry).useValue(new DocumentJobHandlerRegistry()).compile();
    const instance = module.createNestApplication({ logger: false }); configureApp(instance, app.get(Configuration));
    await instance.init(); return instance;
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
  it('blocks raw media before retaining input but admits verified text independently of processor readiness', async () => {
    const a = await account(); const input = manifest(); input.files[0].mediaType = 'image/png'; input.fingerprint = manifestFingerprint(input);
    await expect(jobs.create(a.user.id, input)).rejects.toMatchObject({ status: 503 });
    const empty = new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry());
    expect(await jobs.jobs.countDocuments({ ownerId: a.user.id })).toBe(0);
    expect(await empty.create(a.user.id, manifest())).toMatchObject({ accepted: false, state: 'uploading' });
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
    // Legacy/unknown execution history must still require derived cleanup, unlike an explicit new waiter.
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $unset: { executionNeverStarted: '' } });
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
    await jobs.jobs.updateMany({}, { $set: { state: 'deletion_pending', cleanupPending: true }, $unset: { executionNeverStarted: '' } });
    const registry = new DocumentJobHandlerRegistry(); registry.register({ kind: 'document.process', version: 1,
      parse: input => input, parseResult: value => value, async run() { return {}; },
      async cleanup(context) { if (context.ownerId === a.user.id) throw new Error('SYNTHETIC_CLEANUP_FAILURE'); } });
    await new CloudJobsService(jobs.connection, registry).sweep();
    expect((await jobs.status(a.user.id, first.snapshot.jobId)).state).toBe('deletion_pending');
    expect((await jobs.status(b.user.id, second.snapshot.jobId)).state).toBe('deleted');
  });
  it('accepts a real authenticated text upload with an empty production registry and keeps it across app recreation', async () => {
    const a = await account(), b = await account(); const input = manifest();
    let server = await emptyApplication();
    let id = '';
    try {
      await request(server.getHttpServer()).post('/v1/document-jobs').send(input).expect(401);
      const capability = (await request(server.getHttpServer()).get('/v1/document-jobs/capabilities').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
      expect(capability).toMatchObject({ intakeAvailable: true, available: false, kinds: [], mediaTypes: ['text/plain'], limits: { waitingMs: 86400_000 } });
      const created = (await request(server.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(input).expect(201)).body;
      id = created.jobId;
      await request(server.getHttpServer()).post(`/v1/document-jobs/${id}/submit`).auth(a.accessToken, { type: 'bearer' }).expect(409);
      await request(server.getHttpServer()).put(`/v1/document-jobs/${id}/input?fileId=${input.files[0].fileId}`)
        .auth(a.accessToken, { type: 'bearer' }).set('Content-Type', 'application/octet-stream').send(Buffer.from('synthetic public text')).expect(200);
      const accepted = (await request(server.getHttpServer()).post(`/v1/document-jobs/${id}/submit`).auth(a.accessToken, { type: 'bearer' }).expect(202)).body;
      expect(accepted).toMatchObject({ accepted: true, state: 'waiting_handler', progress: null });
      expect(accepted.expiresAt).toBe(created.expiresAt); expect(accepted.deadline).toBe(created.deadline);
      expect(Date.parse(accepted.expiresAt) - Date.parse((await jobs.jobs.findOne({ _id: id }))!.createdAt.toISOString())).toBe(86400_000);
      await request(server.getHttpServer()).get(`/v1/document-jobs/${id}/result`).auth(a.accessToken, { type: 'bearer' }).expect(409);
      for (const suffix of ['', '/result']) await request(server.getHttpServer()).get(`/v1/document-jobs/${id}${suffix}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
      await request(server.getHttpServer()).post(`/v1/document-jobs/${id}/submit`).auth(b.accessToken, { type: 'bearer' }).expect(404);
      await request(server.getHttpServer()).delete(`/v1/document-jobs/${id}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
      await server.close(); server = await emptyApplication();
      const resumed = (await request(server.getHttpServer()).get(`/v1/document-jobs?clientRequestId=${input.clientRequestId}`).auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
      expect(resumed).toEqual(accepted);
      expect((await request(server.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(input).expect(201)).body.jobId).toBe(id);
      expect((await request(server.getHttpServer()).post(`/v1/document-jobs/${id}/submit`).auth(a.accessToken, { type: 'bearer' }).expect(202)).body).toEqual(accepted);
      const conflict = { ...input, consentVersion: 'changed' }; conflict.fingerprint = manifestFingerprint(conflict);
      await request(server.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(conflict).expect(409);
      expect((await jobs.quotas.findOne({ _id: a.user.id }))?.used).toBe(1);
      const empty = server.get(CloudJobsService);
      for (let i = 0; i < 3; i++) await empty.dispatch(queue);
      expect(await empty.status(a.user.id, id)).toEqual(accepted);
      expect(await queue.getJobCounts('wait', 'prioritized', 'active', 'delayed')).toEqual({ wait: 0, prioritized: 0, active: 0, delayed: 0 });
      expect(handlerCalls).toBe(0);
    } finally { await server.close(); }
  });
  it('promotes a durable waiter when its matching handler arrives on the same single worker', async () => {
    const a = await account(); const parked = await waiting(a.user.id);
    expect(parked.snapshot.state).toBe('waiting_handler'); await parked.service.dispatch(queue);
    worker = new CalendarWorkerRuntime(calendar, quota, app.get(CalendarWebhook), jobs);
    expect(await worker.start()).toBe(true);
    await until(async () => (await jobs.jobs.findOne({ _id: parked.snapshot.jobId }))?.state === 'succeeded');
    expect(handlerCalls).toBe(1);
    expect((await jobs.result(a.user.id, parked.snapshot.jobId)).output.text).toBe('synthetic public text');
    expect((await jobs.jobs.findOne({ _id: parked.snapshot.jobId }))?.executionNeverStarted).toBeUndefined();
  });
  it('does not activate a waiter for a different handler kind', async () => {
    const a = await account(), registry = new DocumentJobHandlerRegistry();
    registry.register({ kind: 'rag.index', version: 1, parse: x => x, parseResult: x => x, async run() { throw new Error('WRONG_KIND'); }, async cleanup() {} });
    const service = new CloudJobsService(jobs.connection, registry); const parked = await waiting(a.user.id, service);
    await service.dispatch(queue);
    expect((await service.status(a.user.id, parked.snapshot.jobId)).state).toBe('waiting_handler');
    expect(await queue.getPrioritizedCount()).toBe(0); expect(handlerCalls).toBe(0);
  });
  it.each(['cancel', 'remove'] as const)('cleans a never-started waiter without any handler after %s and prevents later execution', async action => {
    const a = await account(); const parked = await waiting(a.user.id); const id = parked.snapshot.jobId;
    const receipt = await parked.service[action](a.user.id, id);
    expect(receipt.state).toBe(action === 'cancel' ? 'cancelled' : 'deleted');
    expect((await jobs.quotas.findOne({ _id: a.user.id }))).toMatchObject({ pending: null, used: 1 });
    expect(await jobs.connection.db!.collection('document_inputs.files').countDocuments({ 'metadata.jobId': id })).toBe(0);
    expect((await jobs.jobs.findOne({ _id: id }))?.cleanupPending).toBe(false);
    await jobs.dispatch(queue); await jobs.process(id, async () => {});
    expect((await jobs.status(a.user.id, id)).state).toBe(receipt.state); expect(handlerCalls).toBe(0);
    await expect(jobs.result(a.user.id, id)).rejects.toMatchObject({ status: 409 });
    expect((await parked.service[action](a.user.id, id)).state).toBe(receipt.state);
    expect(await parked.service.create(a.user.id, manifest())).toMatchObject({ state: 'uploading', accepted: false });
  });
  it.each(['deadline', 'expiresAt'] as const)('blocks expired waiting reads before cleanup/handler arrival at the %s boundary', async field => {
    const a = await account(); const parked = await waiting(a.user.id); const id = parked.snapshot.jobId;
    await jobs.jobs.updateOne({ _id: id }, { $set: { [field]: new Date(0) } });
    // No sweep/worker has run yet. Reads/submit already refuse an expired payload.
    await expect(parked.service.status(a.user.id, id)).rejects.toMatchObject({ status: 410 });
    await expect(parked.service.submit(a.user.id, id)).rejects.toMatchObject({ status: 410 });
    await jobs.dispatch(queue);
    expect((await jobs.jobs.findOne({ _id: id }))?.state).toBe('expired');
    expect((await jobs.quotas.findOne({ _id: a.user.id }))).toMatchObject({ pending: null, used: 1 });
    expect(await jobs.connection.db!.collection('document_inputs.files').countDocuments({ 'metadata.jobId': id })).toBe(0);
    expect(handlerCalls).toBe(0); expect(await queue.getPrioritizedCount()).toBe(0);
  });
  it('does not acknowledge deletion while an upload writer is active, then cleans without a handler', async () => {
    const a = await account(), service = withoutHandlers(), input = manifest(); const created = await service.create(a.user.id, input);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const source = Readable.from((async function* () { yield 'synthetic public text'; await gate; })());
    const outcome = service.upload(a.user.id, created.jobId, input.files[0].fileId, source).then(() => null, error => error);
    await until(async () => !!(await jobs.jobs.findOne({ _id: created.jobId }))?.uploads[input.files[0].fileId]);
    expect((await service.remove(a.user.id, created.jobId)).state).toBe('deletion_pending');
    release(); expect(await outcome).toMatchObject({ status: 409 }); await service.sweep();
    expect((await service.status(a.user.id, created.jobId)).state).toBe('deleted');
    expect((await jobs.quotas.findOne({ _id: a.user.id }))).toMatchObject({ pending: null, used: 0 });
  });
  it('parks an already queued notification if that worker has no matching handler, without a false failure', async () => {
    const a = await account(); const { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    await jobs.dispatch(queue); const service = withoutHandlers();
    await service.process(snapshot.jobId, async () => {});
    expect((await service.status(a.user.id, snapshot.jobId))).toMatchObject({ state: 'waiting_handler', accepted: true, error: null });
    const record = await jobs.jobs.findOne({ _id: snapshot.jobId }); expect(record?.outbox).toBe(true); expect(record?.executionNeverStarted).toBe(true);
    expect(handlerCalls).toBe(0);
  });
  it('retains accepted waiting work when Redis fails during readiness promotion, then dispatches it once', async () => {
    const a = await account(); const parked = await waiting(a.user.id), uri = new URL(config.redisUrl);
    const closed = new Queue('lens-jobs', { connection: { host: uri.hostname, port: Number(uri.port), db: 0 } }); await closed.close();
    await expect(jobs.dispatch(closed)).rejects.toThrow();
    expect(await jobs.jobs.findOne({ _id: parked.snapshot.jobId })).toMatchObject({ outbox: true, accepted: true, state: 'dispatch_pending' });
    await jobs.dispatch(queue); await jobs.dispatch(queue);
    expect(await queue.getPrioritizedCount()).toBe(1);
    expect(await queue.getJob(`document-${parked.snapshot.jobId}-1`)).not.toBeNull();
  });
  it('keeps readiness metadata promotion bounded even with a larger waiting backlog', async () => {
    const a = await account(); const parked = await waiting(a.user.id); const original = (await jobs.jobs.findOne({ _id: parked.snapshot.jobId }))!;
    // Dispatcher-only synthetic metadata fixtures, not a claim of bypassing the admission quota.
    await jobs.jobs.insertMany(Array.from({ length: 31 }, () => ({ ...original, _id: randomUUID(), manifest: { ...original.manifest, clientRequestId: randomUUID() } })));
    await jobs.dispatch(queue);
    expect(await jobs.jobs.countDocuments({ state: 'waiting_handler' })).toBe(2);
    expect(await jobs.jobs.countDocuments({ state: 'queued' })).toBe(3);
    expect(await jobs.jobs.countDocuments({ state: 'dispatch_pending' })).toBe(27);
    expect(await queue.getPrioritizedCount()).toBe(3); expect(handlerCalls).toBe(0);
  });
  it('does not resurrect a parked waiter when account deletion precedes handler readiness', async () => {
    const a = await account(); const parked = await waiting(a.user.id);
    await request(app.getHttpServer()).delete('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).send({ currentPassword: 'Synthetic-cloud-password-2026!' }).expect(200);
    await jobs.dispatch(queue); await jobs.process(parked.snapshot.jobId, async () => {});
    expect((await jobs.jobs.findOne({ _id: parked.snapshot.jobId }))?.state).toBe('deleted');
    expect(handlerCalls).toBe(0); expect(await queue.getPrioritizedCount()).toBe(0);
  });
});
