import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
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
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { createRagIndexHandler } from '../src/features/rag/rag-index.handler.js';
import { MongoRagIndexStore } from '../src/features/rag/rag-index.store.js';
import { RagRetriever } from '../src/features/rag/rag-retriever.js';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { createCalendarDocumentHandler } from '../src/features/document-jobs/calendar-document.handler.js';
import { FeatureFlagsService } from '../src/features/feature-flags/services/feature-flags.service.js';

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
        return hold ? hold(input, context) : (await sleep(100), { kind: 'extracted-text' as const, text: input.text }); }, async cleanup() { cleanupCalls++; } }, kind === 'rag.index' ? ['rag-index'] : ['extract-text']);
    const uri = new URL(config.redisUrl); const connection = { host: uri.hostname, port: Number(uri.port), db: 0 };
    queue = new Queue('lens-jobs', { connection }); events = new QueueEvents('lens-jobs', { connection }); await events.waitUntilReady();
  });
  afterAll(async () => { delete process.env.LENS_RAG_INDEX_ENABLED; await worker?.stop(); await (await quota?.connect())?.del('lens-worker:singleton', 'lens-worker:health'); await events?.close(); await queue?.close(); await app?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    await worker?.stop(); worker = undefined; hold = undefined; jobs.poisoned = false; handlerCalls = 0; calendarCalls = 0; Object.assign(config, { enabled: true });
    await queue.obliterate({ force: true }); // This queue is only in this invocation's disposable Redis container.
    await jobs.jobs.deleteMany({}); await jobs.quotas.deleteMany({});
    await calendar.jobs.deleteMany({}); await calendar.connections.deleteMany({});
    await publishWorker();
  });
  async function publishWorker(purposes = ['extract-text', 'rag-index', 'calendar-draft']) {
    const redis = await quota.connect();
    await redis.set('lens-worker:singleton', 'synthetic-cloud-owner', 'PX', 45_000);
    await redis.set('lens-worker:health', JSON.stringify({ owner: 'synthetic-cloud-owner', running: true, at: Date.now(), maintenanceAgeMs: 0, purposes }), 'PX', 30_000);
  }
  async function account() { return (await request(app.getHttpServer()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `cloud-${randomUUID()}@example.invalid`, password: 'Synthetic-cloud-password-2026!' }).expect(201)).body; }
  async function prepare(owner: string, input = manifest()) {
    const snapshot = await jobs.create(owner, input);
    for (const file of input.files) await jobs.upload(owner, snapshot.jobId, file.fileId, Readable.from([input.purpose === 'rag-index' ? ragText('synthetic public text') : 'synthetic public text']));
    return { snapshot, input };
  }
  const withoutHandlers = () => new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry(), jobs.availability);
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
    for (const suffix of ['submit', 'cancel']) {
      await request(app.getHttpServer()).post(`/v1/document-jobs/${created.jobId}/${suffix}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
      await request(app.getHttpServer()).post(`/v1/document-jobs/${created.jobId}/${suffix}`).expect(401);
    }
    await request(app.getHttpServer()).put(`/v1/document-jobs/${created.jobId}/input`).query({ fileId: body.files[0].fileId })
      .auth(b.accessToken, { type: 'bearer' }).set('Content-Type', 'application/octet-stream').send(Buffer.from('synthetic public text')).expect(404);
    await request(app.getHttpServer()).delete(`/v1/document-jobs/${created.jobId}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
    expect((await jobs.status(a.user.id, created.jobId)).state).toBe('uploading');
    await request(app.getHttpServer()).post(`/v1/document-jobs/${created.jobId}/submit`).auth(a.accessToken, { type: 'bearer' }).expect(409);
    expect(handlerCalls).toBe(0);
  });
  it('advertises exact worker purposes and blocks unsupported HTTP work without quota, blobs or provider calls', async () => {
    const a = await account(); await publishWorker(['calendar-draft']);
    const result = (await request(app.getHttpServer()).get('/v1/document-jobs/capabilities').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(result.purposeSupport['extract-text']).toMatchObject({ available: false, workerReady: false, reason: 'unsupported' });
    await request(app.getHttpServer()).post('/v1/document-jobs').auth(a.accessToken, { type: 'bearer' }).send(manifest()).expect(503);
    expect(await jobs.jobs.countDocuments({ ownerId: a.user.id })).toBe(0);
    expect(await jobs.quotas.findOne({ _id: a.user.id })).toBeNull();
    expect(await jobs.connection.db!.collection('document_inputs.files').countDocuments({ 'metadata.ownerId': a.user.id })).toBe(0);
    expect(handlerCalls).toBe(0);
  });
  it('checks changes before upload/submit but retains the original receipt and permits deletion', async () => {
    const a = await account(), input = manifest(), created = await jobs.create(a.user.id, input);
    await publishWorker(['rag-index']);
    await expect(jobs.upload(a.user.id, created.jobId, input.files[0].fileId, Readable.from(['synthetic public text']))).rejects.toMatchObject({ status: 503 });
    expect((await jobs.create(a.user.id, input)).jobId).toBe(created.jobId);
    expect((await jobs.lookup(a.user.id, input.clientRequestId))?.jobId).toBe(created.jobId);
    await publishWorker(); await jobs.upload(a.user.id, created.jobId, input.files[0].fileId, Readable.from(['synthetic public text']));
    await publishWorker(['rag-index']);
    await expect(jobs.submit(a.user.id, created.jobId)).rejects.toMatchObject({ status: 503 });
    expect((await jobs.status(a.user.id, created.jobId)).accepted).toBe(false);
    expect((await jobs.remove(a.user.id, created.jobId)).state).toBe('deleted');
    expect((await jobs.quotas.findOne({ _id: a.user.id }))?.used).toBe(0); expect(handlerCalls).toBe(0);
  });
  it('keeps accepted jobs readable and idempotent when worker proof becomes stale or foreign', async () => {
    const a = await account(), { input, snapshot } = await prepare(a.user.id);
    const accepted = await jobs.submit(a.user.id, snapshot.jobId);
    const redis = await quota.connect();
    await redis.set('lens-worker:singleton', 'another-owner');
    expect((await jobs.capabilities()).available).toBe(false);
    expect(await jobs.submit(a.user.id, snapshot.jobId)).toEqual(accepted);
    expect((await jobs.create(a.user.id, input)).jobId).toBe(snapshot.jobId);
    expect((await jobs.status(a.user.id, snapshot.jobId)).accepted).toBe(true);
    await jobs.remove(a.user.id, snapshot.jobId);
    await redis.del('lens-worker:singleton', 'lens-worker:health');
    await expect(jobs.create(a.user.id, manifest())).rejects.toMatchObject({ status: 503 });
    expect(handlerCalls).toBe(0);
  });
  it('does not dispatch an accepted extract-text job into a calendar-only document processor', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    const registry = new DocumentJobHandlerRegistry(); let invoked = false;
    registry.register({ kind: 'document.process', version: 1, parse: x => x, parseResult: x => x,
      async run() { invoked = true; throw new Error('WRONG_PURPOSE'); }, async cleanup() {} }, ['calendar-draft']);
    const switched = new CloudJobsService(jobs.connection, registry, jobs.availability);
    await switched.dispatch(queue); await switched.process(snapshot.jobId, async () => {});
    expect((await jobs.status(a.user.id, snapshot.jobId)).state).toBe('waiting_handler');
    expect(await queue.getWaitingCount() + await queue.getPrioritizedCount()).toBe(0); expect(invoked).toBe(false);
    expect((await jobs.remove(a.user.id, snapshot.jobId)).state).toBe('deleted');
  });
  it('honors the existing admin kill switch even for a live supported processor', async () => {
    const a = await account(), flags = app.get(FeatureFlagsService);
    const revision = (await flags.list()).find(flag => flag.key === 'cloudJobs')!.revision;
    await flags.update(a.user.id, 'cloudJobs', { enabled: false, expectedRevision: revision, reason: 'Synthetic capability test' });
    try {
      expect((await jobs.capabilities()).purposeSupport?.['extract-text']).toMatchObject({ workerReady: true, available: false, reason: 'disabled' });
      await expect(jobs.create(a.user.id, manifest())).rejects.toMatchObject({ status: 503 });
      expect(await jobs.quotas.findOne({ _id: a.user.id })).toBeNull(); expect(handlerCalls).toBe(0);
    } finally { await flags.update(a.user.id, 'cloudJobs', { enabled: true, expectedRevision: revision + 1, reason: 'Restore synthetic flag' }); }
  });
  it('retains durable rate-limit execution budget and due time across service reconstruction; never starts fourth execution', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    hold = async () => { throw new AiProviderError('RATE_LIMITED', 'gemini', 'synthetic', 60_000); };
    for (let execution = 1; execution <= 3; execution++) {
      await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { dispatchAt: new Date(Date.now() - 1) } });
      await new CloudJobsService(jobs.connection, jobs.handlers).process(snapshot.jobId, async () => {});
      const row = await jobs.jobs.findOne({ _id: snapshot.jobId }); expect(row?.executions).toBe(execution);
      if (execution < 3) {
        expect(row?.state).toBe('dispatch_pending'); expect(+row!.dispatchAt!).toBeGreaterThan(Date.now() + 55_000);
        await jobs.process(snapshot.jobId, async () => {}); expect(handlerCalls).toBe(execution);
      } else expect(row?.state).toBe('failed');
    }
    await jobs.process(snapshot.jobId, async () => {}); expect(handlerCalls).toBe(3);
  });
  it('fences stale deliveries and retains checkpoint/progress while recovering a validated result', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    await jobs.process(snapshot.jobId, async () => {}, { generation: 99, execution: 0 }); expect(handlerCalls).toBe(0);
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { state: 'processing', executions: 3, leaseUntil: new Date(0), checkpoint: { version: 1, phase: 'validated_result', marker: 'saved' }, progress: 0.8 } });
    await jobs.sweep();
    hold = async (input, context) => { expect(context.resumeCheckpoint).toMatchObject({ marker: 'saved' }); await context.progress!('validating_result', 0.2); return { kind: 'extracted-text', text: input.text }; };
    await jobs.process(snapshot.jobId, async () => {});
    expect(await jobs.status(a.user.id, snapshot.jobId)).toMatchObject({ state: 'succeeded', progress: 1 });
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.executions).toBe(3);
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(1);
    await jobs.process(snapshot.jobId, async () => {}); expect(handlerCalls).toBe(1);
  });
  it('does not replay unknown provider effects or legacy execution history after lease loss', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { state: 'processing', leaseUntil: new Date(0), providerStarted: true }, $unset: { runtimeVersion: '', executions: '' } });
    await jobs.sweep(); expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.state).toBe('failed');
    await jobs.process(snapshot.jobId, async () => {}); expect(handlerCalls).toBe(0);
  });
  it('stops admission in a runtime whose handler ignores cancellation instead of freeing an unsafe slot', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    hold = async () => new Promise<never>(() => {});
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { deadline: new Date(Date.now() + 250) } });
    await jobs.process(snapshot.jobId, async () => {});
    expect(jobs.poisoned).toBe(true);
    await expect(jobs.process(snapshot.jobId, async () => {})).rejects.toThrow('WORKER_UNHEALTHY');
    expect(handlerCalls).toBe(1);
  });
  it('resolves an actually committed transaction after a simulated lost commit ACK without re-running handler', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    const original = jobs.connection.startSession.bind(jobs.connection);
    const fault = jest.spyOn(jobs.connection, 'startSession').mockImplementation(async (...args) => {
      const session = await original(...args); const transaction = session.withTransaction.bind(session);
      session.withTransaction = (async (...options: any[]) => {
        const result = await (transaction as any)(...options); fault.mockRestore();
        throw new Error('SYNTHETIC_LOST_COMMIT_ACK');
      }) as any;
      return session;
    });
    try { await jobs.process(snapshot.jobId, async () => {}); } finally { fault.mockRestore(); }
    expect(await jobs.status(a.user.id, snapshot.jobId)).toMatchObject({ state: 'succeeded' });
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))).not.toHaveProperty('diagnostic');
    await jobs.process(snapshot.jobId, async () => {}); expect(handlerCalls).toBe(1);
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(1);
  });
  it('bounds queue reconstruction without resetting accepted intent or budget', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    for (let delivery = 1; delivery <= 5; delivery++) {
      await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { dispatchAt: new Date(0) } });
      await jobs.dispatch(queue);
      const row = await jobs.jobs.findOne({ _id: snapshot.jobId }); expect(row?.dispatches).toBe(delivery);
      const queued = await queue.getJob(`document-${snapshot.jobId}-1`); await queued?.remove();
    }
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { dispatchAt: new Date(0) } });
    await jobs.dispatch(queue); expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))?.state).toBe('failed'); expect(handlerCalls).toBe(0);
  });
  it('rejects calendar extraction before upload when flag is off or consent belongs to old extract-text', async () => {
    const a = await account(); const previous = process.env.LENS_DOCUMENT_CALENDAR_ENABLED, provider = process.env.AI_PROVIDER;
    try {
      const input = manifest('text', 1, 'calendar-draft'); delete process.env.LENS_DOCUMENT_CALENDAR_ENABLED;
      await expect(jobs.create(a.user.id, input)).rejects.toMatchObject({ status: 503 });
      process.env.LENS_DOCUMENT_CALENDAR_ENABLED = 'true'; process.env.AI_PROVIDER = 'gemini';
      await expect(jobs.create(a.user.id, input)).rejects.toMatchObject({ status: 503 });
    } finally { if (previous === undefined) delete process.env.LENS_DOCUMENT_CALENDAR_ENABLED; else process.env.LENS_DOCUMENT_CALENDAR_ENABLED = previous;
      if (provider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = provider; }
  });
  it.each([
    ['json', 'CALENDAR_OUTPUT_JSON_INVALID'], ['schema', 'CALENDAR_OUTPUT_SCHEMA_INVALID'],
    ['source', 'CALENDAR_SOURCE_REF_INVALID'], ['consent', 'PROVIDER_CONSENT_CHANGED'],
    ['provider', 'AI_AUTH_REQUIRED'], ['stream', 'AI_INVALID_OUTPUT'], ['unknown', 'AI_UNAVAILABLE'],
  ])('persists safe calendar %s diagnosis through the actual queue and owner HTTP boundary', async (scenario, code) => {
    const a = await account(), b = await account();
    const previous = process.env.LENS_DOCUMENT_CALENDAR_ENABLED, previousProvider = process.env.AI_PROVIDER;
    process.env.LENS_DOCUMENT_CALENDAR_ENABLED = 'true'; process.env.AI_PROVIDER = 'codex';
    try {
      const source = 'Public meeting 2026-11-15 09:00-10:00'; let calls = 0;
      const candidate = { title: 'Public meeting', date: '2026-11-15', start: '09:00', end: '10:00',
        endDate: '2026-11-15', allDay: false, sourceRefs: [{ page: 1, quote: scenario === 'source' ? 'Invented meeting' : source, start: 0, end: source.length }] };
      const provider = { id: 'codex' as const, model: scenario === 'consent' ? 'different-model' : 'synthetic-contract', async *stream() {
        calls++;
        if (scenario === 'provider') throw new AiProviderError('AUTH_REQUIRED', 'codex', 'SYNTHETIC_PRIVATE_PROVIDER_BODY');
        if (scenario === 'unknown') throw Object.assign(new Error('SYNTHETIC_PRIVATE_PROVIDER_BODY'), { code: 'AI_AUTH_REQUIRED' });
        yield { type: 'delta' as const, text: scenario === 'json' ? 'SYNTHETIC_PRIVATE_PROVIDER_BODY' :
          JSON.stringify({ drafts: [candidate], truncated: scenario === 'schema' ? 'false' : false }) };
        yield { type: 'complete' as const, finishReason: scenario === 'stream' ? 'length' as const : 'stop' as const, model: 'synthetic-contract' };
      } };
      const gateway = new AiGateway(provider, readAiConfig({ NODE_ENV: 'test', AI_PROVIDER: 'fake' }), new ProviderGate());
      const registry = new DocumentJobHandlerRegistry(); registry.register(createCalendarDocumentHandler(gateway), ['calendar-draft']);
      const service = new CloudJobsService(jobs.connection, registry, jobs.availability);
      const text = JSON.stringify({ version: 1, documentId: 'synthetic-calendar', documentVersion: 1,
        provider: { id: 'codex', model: 'synthetic-contract' }, pages: [{ page: 1, text: source, sha256: createHash('sha256').update(source).digest('hex') }] });
      const input = manifest(text, 1, 'calendar-draft'); input.consentVersion = 'calendar-draft-demo-v1'; input.fingerprint = manifestFingerprint(input);
      const created = await service.create(a.user.id, input);
      await service.upload(a.user.id, created.jobId, input.files[0].fileId, Readable.from([text])); await service.submit(a.user.id, created.jobId);
      await service.dispatch(queue); expect((await service.status(a.user.id, created.jobId)).state).toBe('queued');
      await service.process(created.jobId, async () => {});
      const response = await request(app.getHttpServer()).get(`/v1/document-jobs/${created.jobId}`).auth(a.accessToken, { type: 'bearer' }).expect(200);
      expect(response.body).toMatchObject({ state: 'failed', error: 'JOB_UNAVAILABLE', executions: 1,
        diagnostic: { version: 1, phase: 'handler', code } });
      expect(JSON.stringify(response.body)).not.toContain('SYNTHETIC_PRIVATE');
      expect((await jobs.jobs.findOne({ _id: created.jobId }))?.diagnostic).toEqual({ version: 1, phase: 'handler', code });
      await request(app.getHttpServer()).get(`/v1/document-jobs/${created.jobId}`).auth(b.accessToken, { type: 'bearer' }).expect(404);
      await request(app.getHttpServer()).get(`/v1/document-jobs/${created.jobId}`).expect(401);
      await expect(service.result(a.user.id, created.jobId)).rejects.toMatchObject({ status: 409 });
      await service.process(created.jobId, async () => {}); expect(calls).toBe(scenario === 'consent' ? 0 : 1);
      expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: created.jobId })).toBe(0);
      expect(await calendar.jobs.countDocuments({ userId: a.user.id })).toBe(0); expect(calendarCalls).toBe(0);
    } finally {
      if (previous === undefined) delete process.env.LENS_DOCUMENT_CALENDAR_ENABLED; else process.env.LENS_DOCUMENT_CALENDAR_ENABLED = previous;
      if (previousProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previousProvider;
    }
  });
  it('keeps legacy failures readable and filters forged diagnostic storage before HTTP projection', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id);
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { state: 'failed', error: 'JOB_UNAVAILABLE' } });
    expect(await jobs.status(a.user.id, snapshot.jobId)).not.toHaveProperty('diagnostic');
    for (const diagnostic of [
      { version: 1, phase: 'handler', code: 'SYNTHETIC_PRIVATE' },
      { version: 1, phase: 'SYNTHETIC_PRIVATE', code: 'INTERNAL' },
      { version: 1, phase: 'handler', code: 'INTERNAL', message: 'SYNTHETIC_PRIVATE', stack: 'SYNTHETIC_PRIVATE' },
    ]) {
      await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { diagnostic: diagnostic as any } });
      const response = await request(app.getHttpServer()).get(`/v1/document-jobs/${snapshot.jobId}`).auth(a.accessToken, { type: 'bearer' }).expect(200);
      expect(JSON.stringify(response.body)).not.toContain('SYNTHETIC_PRIVATE');
      expect(response.body.diagnostic).toEqual(diagnostic.code === 'INTERNAL' && diagnostic.phase === 'handler'
        ? { version: 1, phase: 'handler', code: 'INTERNAL' } : undefined);
    }
    await jobs.remove(a.user.id, snapshot.jobId);
  });
  it('clears a retry diagnosis at the next attempt and success without losing retry fencing', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    hold = async () => { throw new AiProviderError('RATE_LIMITED', 'codex', 'SYNTHETIC_PRIVATE', 500); };
    await jobs.process(snapshot.jobId, async () => {});
    expect(await jobs.status(a.user.id, snapshot.jobId)).toMatchObject({ state: 'dispatch_pending', executions: 1,
      diagnostic: { version: 1, phase: 'handler', code: 'AI_RATE_LIMITED' } });
    await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { dispatchAt: new Date(0) } });
    hold = async input => {
      const row = await jobs.jobs.findOne({ _id: snapshot.jobId }); expect(row).not.toHaveProperty('diagnostic'); expect(row).not.toHaveProperty('error');
      return { kind: 'extracted-text', text: input.text };
    };
    await jobs.process(snapshot.jobId, async () => {});
    expect(await jobs.status(a.user.id, snapshot.jobId)).toMatchObject({ state: 'succeeded', executions: 2, error: null });
    expect(await jobs.status(a.user.id, snapshot.jobId)).not.toHaveProperty('diagnostic');
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(1);
  });
  it('does not attach a failure diagnostic after cancellation has fenced the execution', async () => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    hold = async () => { await jobs.cancel(a.user.id, snapshot.jobId); throw new Error('SYNTHETIC_PRIVATE'); };
    await jobs.process(snapshot.jobId, async () => {});
    expect(await jobs.status(a.user.id, snapshot.jobId)).toMatchObject({ state: 'cancelled' });
    expect((await jobs.jobs.findOne({ _id: snapshot.jobId }))).not.toHaveProperty('diagnostic');
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(0);
  });
  it.each(['input', 'result_validation', 'commit'] as const)('records the %s phase without exposing an exception body', async phase => {
    const a = await account(), { snapshot } = await prepare(a.user.id); await jobs.submit(a.user.id, snapshot.jobId);
    if (phase === 'input') await jobs.jobs.updateOne({ _id: snapshot.jobId }, { $set: { 'manifest.files.0.byteLength': 1 } });
    if (phase === 'result_validation') hold = async () => ({ kind: 'unexpected-result' } as any);
    const fault = phase === 'commit' ? jest.spyOn(jobs.connection, 'startSession').mockRejectedValueOnce(new Error('SYNTHETIC_PRIVATE_COMMIT')) : undefined;
    try { await jobs.process(snapshot.jobId, async () => {}); } finally { fault?.mockRestore(); }
    const status = await jobs.status(a.user.id, snapshot.jobId);
    expect(status).toMatchObject({ state: 'failed', diagnostic: { version: 1, phase,
      code: phase === 'input' ? 'JOB_INPUT_INVALID' : phase === 'result_validation' ? 'JOB_RESULT_INVALID' : 'INTERNAL' } });
    expect(JSON.stringify(status)).not.toContain('SYNTHETIC_PRIVATE');
    expect(await jobs.connection.db!.collection('document_job_completions').countDocuments({ jobId: snapshot.jobId })).toBe(0);
  });
  it('processes approved extracted text through real gateway/handler and persisted typed result without calendar writes', async () => {
    const a = await account(), b = await account(); const previous = process.env.LENS_DOCUMENT_CALENDAR_ENABLED, previousProvider = process.env.AI_PROVIDER;
    process.env.LENS_DOCUMENT_CALENDAR_ENABLED = 'true'; process.env.AI_PROVIDER = 'gemini';
    try {
      const source = 'Public meeting 2026-10-24 09:00-10:00 weekly at Room 5'; let calls = 0;
      const provider = { id: 'gemini' as const, model: 'synthetic-contract', async *stream() { calls++;
        yield { type: 'delta' as const, text: JSON.stringify({ drafts: [{ title: 'Public meeting', date: '2026-10-24', start: '09:00', end: '10:00', endDate: '2026-10-24', allDay: false,
          location: 'Room 5', recurrence: { frequency: 'weekly', interval: 1, weekdays: [6] }, sourceRefs: [{ page: 1, quote: source, start: 3, end: source.length }] }], truncated: false }) };
        yield { type: 'complete' as const, finishReason: 'stop' as const, model: 'synthetic-contract' }; } };
      const gateway = new AiGateway(provider, readAiConfig({ NODE_ENV: 'test', AI_PROVIDER: 'fake' }), new ProviderGate());
      const registry = new DocumentJobHandlerRegistry(); registry.register(createCalendarDocumentHandler(gateway), ['calendar-draft']);
      const service = new CloudJobsService(jobs.connection, registry, jobs.availability);
      const text = JSON.stringify({ version: 1, documentId: 'public-source', documentVersion: 1, provider: { id: provider.id, model: provider.model },
        pages: [{ page: 1, text: source, sha256: createHash('sha256').update(source).digest('hex') }] });
      const input = manifest(text, 1, 'calendar-draft'); input.consentVersion = 'calendar-draft-demo-v1'; input.fingerprint = manifestFingerprint(input);
      const created = await service.create(a.user.id, input);
      await service.upload(a.user.id, created.jobId, input.files[0].fileId, Readable.from([text])); await service.submit(a.user.id, created.jobId);
      await service.process(created.jobId, async () => {});
      const result = await new CloudJobsService(jobs.connection, registry).result(a.user.id, created.jobId);
      expect(result.output).toMatchObject({ kind: 'calendar-drafts', source: { documentId: 'public-source', documentVersion: 1 }, drafts: [{ status: 'ready_for_review', location: 'Room 5', recurrence: { frequency: 'weekly', interval: 1, weekdays: [6] }, warnings: ['RECURRENCE_NO_END'] }] });
      expect(result.checksum).toBe(createHash('sha256').update(JSON.stringify(result.output)).digest('hex'));
      await expect(service.result(b.user.id, created.jobId)).rejects.toMatchObject({ status: 404 });
      await service.process(created.jobId, async () => {}); expect(calls).toBe(1); expect(calendarCalls).toBe(0);
      expect(await calendar.jobs.countDocuments({ userId: a.user.id })).toBe(0);
    } finally { if (previous === undefined) delete process.env.LENS_DOCUMENT_CALENDAR_ENABLED; else process.env.LENS_DOCUMENT_CALENDAR_ENABLED = previous;
      if (previousProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previousProvider; }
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
  it('blocks raw media and refuses unsupported new work before quota or input retention', async () => {
    const a = await account(); const input = manifest(); input.files[0].mediaType = 'image/png'; input.fingerprint = manifestFingerprint(input);
    await expect(jobs.create(a.user.id, input)).rejects.toMatchObject({ status: 503 });
    const empty = new CloudJobsService(jobs.connection, new DocumentJobHandlerRegistry());
    expect(await jobs.jobs.countDocuments({ ownerId: a.user.id })).toBe(0);
    await expect(empty.create(a.user.id, manifest())).rejects.toMatchObject({ status: 503 });
    expect(await jobs.quotas.findOne({ _id: a.user.id })).toBeNull();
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
  it('runs a job at once when an idle worker claims it before queue.add returns', async () => {
    const owner = (await account()).user.id;
    const { snapshot } = await prepare(owner); await jobs.submit(owner, snapshot.jobId);
    const eager = { add: async (_kind: string, data: { id: string; generation: number; execution: number }) => { await jobs.process(data.id, async () => {}, data); },
      getPrioritized: async () => [] } as unknown as Queue;
    await jobs.dispatch(eager);
    expect(await jobs.jobs.findOne({ _id: snapshot.jobId })).toMatchObject({ state: 'succeeded', executions: 1, dispatches: 1, outbox: false });
    expect(handlerCalls).toBe(1);
  });
  function ragRuntime(embedder = new FakeAiAdapter()) {
    const store = new MongoRagIndexStore(jobs.connection.db!);
    const registry = new DocumentJobHandlerRegistry();
    registry.register(createRagIndexHandler(embedder, store), ['rag-index']);
    const service = new CloudJobsService(jobs.connection, registry, jobs.availability);
    const retriever = new RagRetriever(store, embedder);
    const documentId = randomUUID();

    return {
      service, store, retriever, documentId,
      async start() {
        worker = new CalendarWorkerRuntime(calendar, quota, app.get(CalendarWebhook), service);
        expect(await worker.start()).toBe(true);
      },
      async submit(owner: string, version = 1) {
        const text = 'synthetic public text version ' + version;
        const payload = JSON.stringify({ ...JSON.parse(ragText(text)), documentId, version });
        const input = manifest(text, 1, 'rag-index');
        Object.assign(input.files[0], { byteLength: Buffer.byteLength(payload), sha256: createHash('sha256').update(payload).digest('hex') });
        input.fingerprint = manifestFingerprint(input);
        const created = await service.create(owner, input);
        await service.upload(owner, created.jobId, input.files[0].fileId, Readable.from([payload]));
        return service.submit(owner, created.jobId);
      },
    };
  }

  it.each(['cancel', 'remove'] as const)('fences RAG embedding on %s and ignores stale delivery after shared worker restart', async action => {
    const owner = (await account()).user.id;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let started = false;
    const embedder = new FakeAiAdapter();
    const embed = jest.spyOn(embedder, 'embed').mockImplementation(async texts => {
      started = true;
      await gate;
      return new FakeAiAdapter().embed(texts);
    });
    const runtime = ragRuntime(embedder);
    await (await quota.connect()).del('lens-worker:singleton');
    await runtime.start();
    const { jobId } = await runtime.submit(owner);
    try {
      await until(async () => started);
      const active = await jobs.jobs.findOne({ _id: jobId });
      expect(active?.state).toBe('processing');
      expect((await runtime.service[action](owner, jobId)).state).toBe(action === 'cancel' ? 'cancelled' : 'deletion_pending');
      expect((await jobs.jobs.findOne({ _id: jobId }))?.cleanupPending).toBe(true);
      await expect(runtime.service.result(owner, jobId)).rejects.toMatchObject({ status: 409 });
      release();
      await until(async () => (await jobs.jobs.findOne({ _id: jobId }))?.cleanupPending === false);
      await worker!.stop();
      await runtime.start();
      const replay = await queue.add('rag.index', { id: jobId, generation: active!.generation, execution: active!.executions }, { jobId: randomUUID() });
      await replay.waitUntilFinished(events, 5000);
      expect(embed).toHaveBeenCalledTimes(1);
      expect((await runtime.service.status(owner, jobId)).state).toBe(action === 'cancel' ? 'cancelled' : 'deleted');
      expect(await runtime.retriever.status(owner, runtime.documentId, 1)).toEqual({ status: 'missing' });
      expect(await runtime.store.indexes.countDocuments({ ownerId: owner })).toBe(0);
    } finally { release(); }
  });

  it('cleans an uncommitted RAG index after the shared worker loses its lease', async () => {
    const owner = (await account()).user.id;
    const runtime = ragRuntime();
    const save = runtime.store.save.bind(runtime.store);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let indexWritten = false;
    jest.spyOn(runtime.store, 'save').mockImplementation(async index => {
      await save(index);
      indexWritten = true;
      await gate;
    });
    const redis = await quota.connect();
    await redis.del('lens-worker:singleton');
    await runtime.start();
    const { jobId } = await runtime.submit(owner);
    try {
      await until(async () => indexWritten);
      const active = await jobs.jobs.findOne({ _id: jobId });
      expect(active?.state).toBe('processing');
      expect(await runtime.store.indexes.countDocuments({ ownerId: owner })).toBe(1);

      await redis.del('lens-worker:singleton');
      await jobs.jobs.updateOne({ _id: jobId, lease: active!.lease }, { $set: { leaseUntil: new Date(0) } });
      release();
      await worker!.stop();
      await runtime.start();
      await until(async () => {
        const recovered = await jobs.jobs.findOne({ _id: jobId });
        return recovered?.state === 'failed' && recovered.cleanupPending === false;
      });

      await expect(runtime.service.result(owner, jobId)).rejects.toMatchObject({ status: 409 });
      expect(await runtime.retriever.status(owner, runtime.documentId, 1)).toEqual({ status: 'missing' });
      expect(await runtime.store.indexes.countDocuments({ ownerId: owner })).toBe(0);
    } finally { release(); }
  });

  it('keeps only the new RAG version through old job cleanup and duplicate delivery', async () => {
    const owner = (await account()).user.id;
    const other = (await account()).user.id;
    const embedder = new FakeAiAdapter();
    const embed = jest.spyOn(embedder, 'embed');
    const runtime = ragRuntime(embedder);
    await (await quota.connect()).del('lens-worker:singleton');
    await runtime.start();
    const first = await runtime.submit(owner);
    await until(async () => (await jobs.jobs.findOne({ _id: first.jobId }))?.reserved === false);
    expect((await runtime.service.result(owner, first.jobId)).output).toMatchObject({ kind: 'rag-index', version: 1 });
    const second = await runtime.submit(owner, 2);
    await until(async () => (await jobs.jobs.findOne({ _id: second.jobId }))?.reserved === false);
    expect((await runtime.service.result(owner, second.jobId)).output).toMatchObject({ kind: 'rag-index', version: 2 });

    expect((await runtime.service.remove(owner, first.jobId)).state).toBe('deleted');
    const current = await jobs.jobs.findOne({ _id: second.jobId });
    const duplicate = await queue.add('rag.index', { id: second.jobId, generation: current!.generation, execution: 0 }, { jobId: randomUUID() });
    await duplicate.waitUntilFinished(events, 5000);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(await runtime.store.indexes.countDocuments({ ownerId: owner })).toBe(1);
    expect(await runtime.retriever.status(owner, runtime.documentId, 1)).toEqual({ status: 'missing' });
    expect(await runtime.retriever.status(owner, runtime.documentId, 2)).toMatchObject({ status: 'ready', chunkCount: 1 });
    expect(await runtime.retriever.status(other, runtime.documentId, 2)).toEqual({ status: 'missing' });
    await expect(runtime.service.result(other, second.jobId)).rejects.toMatchObject({ status: 404 });
    const query = { ownerId: owner, documentId: runtime.documentId, version: 2, question: 'synthetic public text' };
    const signal = new AbortController().signal;
    await expect(runtime.retriever.retrieve(query, signal)).resolves.toBeDefined();
    await expect(runtime.retriever.retrieve({ ...query, version: 1 }, signal)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(runtime.retriever.retrieve({ ...query, ownerId: other }, signal)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects a late RAG submission for an older document version', async () => {
    const owner = (await account()).user.id;
    const runtime = ragRuntime();
    await (await quota.connect()).del('lens-worker:singleton');
    await runtime.start();
    const current = await runtime.submit(owner, 2);
    await until(async () => (await jobs.jobs.findOne({ _id: current.jobId }))?.reserved === false);
    expect((await runtime.service.result(owner, current.jobId)).output).toMatchObject({ version: 2 });

    const stale = await runtime.submit(owner, 1);
    await until(async () => (await jobs.jobs.findOne({ _id: stale.jobId }))?.reserved === false);
    expect((await runtime.service.status(owner, stale.jobId)).state).toBe('failed');
    await expect(runtime.service.result(owner, stale.jobId)).rejects.toMatchObject({ status: 409 });
    expect((await runtime.service.remove(owner, stale.jobId)).state).toBe('deleted');
    expect(await runtime.retriever.status(owner, runtime.documentId, 1)).toEqual({ status: 'missing' });
    expect(await runtime.retriever.status(owner, runtime.documentId, 2)).toMatchObject({ status: 'ready' });
    expect(await runtime.store.indexes.countDocuments({ ownerId: owner })).toBe(1);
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
    await (await quota.connect()).del('lens-worker:singleton');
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
    await (await quota.connect()).del('lens-worker:singleton');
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
      async cleanup(context) { if (context.ownerId === a.user.id) throw new Error('SYNTHETIC_CLEANUP_FAILURE'); } }, ['extract-text']);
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
      expect(capability).toMatchObject({ intakeAvailable: true, available: true, kinds: [], mediaTypes: ['text/plain'], limits: { waitingMs: 900_000 },
        purposeSupport: { 'extract-text': { available: true, workerReady: true } } });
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
    await (await quota.connect()).del('lens-worker:singleton');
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
    const service = new CloudJobsService(jobs.connection, registry, jobs.availability); const parked = await waiting(a.user.id, service);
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
    try {
      const pending = await jobs.jobs.findOne({ _id: created.jobId });
      const receipts = await Promise.all([service.remove(a.user.id, created.jobId), service.cancel(a.user.id, created.jobId)]);
      expect(receipts.map(receipt => receipt.state)).toEqual(['deletion_pending', 'deletion_pending']);
      expect(await jobs.jobs.findOne({ _id: created.jobId })).toMatchObject({
        generation: pending!.generation, stateVersion: pending!.stateVersion, state: 'deletion_pending',
      });
    } finally { release(); }
    expect(await outcome).toMatchObject({ status: 409 }); await service.sweep();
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
