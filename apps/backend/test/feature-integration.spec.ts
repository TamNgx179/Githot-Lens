import 'reflect-metadata';
import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication, DynamicModule } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Redis } from 'ioredis';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { FeatureIntegrationModule } from '../src/feature-integration.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { AI_CONFIG, EMBEDDING_PROVIDER } from '../src/features/ai/ai.tokens.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import type { EmbeddingProvider } from '../src/features/ai/ai.types.js';
import { CloudJobsService } from '../src/features/document-jobs/cloud-jobs.service.js';
import { DocumentJobHandlerRegistry } from '../src/features/document-jobs/job-handler.registry.js';
import { manifestFingerprint, type JobManifest } from '../src/features/document-jobs/cloud-job.contract.js';
import { RagIndexRepository } from '../src/features/rag/rag.module.js';
import { createRagIndexHandler } from '../src/features/rag/rag-index.handler.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const password = 'Synthetic-integration-password-2026!';
function batch(ownerId: string, version = 1, large = false) {
  return { ownerId, documentId: randomUUID(), version, consentId: randomUUID(), chunks: Array.from({ length: large ? 13 : 1 }, (_, index) => {
    const text = large ? 'x'.repeat(index === 12 ? 2000 : 4000) : 'Synthetic public source';
    return { chunkId: `chunk-${index}`, page: index + 1, text, checksum: digest(text) };
  }) };
}
const manifest = (text: string, consentVersion = 'rag-demo-v1'): JobManifest => {
  const value: JobManifest = { version: 1, clientRequestId: randomUUID(), fingerprint: '', purpose: 'rag-index', consentVersion, confirmed: true,
    referenceTime: new Date().toISOString(), timezone: 'UTC', files: [{ fileId: randomUUID(), mediaType: 'text/plain', byteLength: Buffer.byteLength(text), sha256: digest(text) }] };
  value.fingerprint = manifestFingerprint(value); return value;
};
describe('Tâm feature composition, real auth HTTP + Mongo RAG job lifecycle', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, jobs: CloudJobsService, store: RagIndexRepository;
  let owner: any, other: any;
  beforeAll(async () => {
    process.env.LENS_CHAT_ENABLED = 'true'; process.env.LENS_RAG_INDEX_ENABLED = 'true'; delete process.env.LENS_RAG_ANSWERING_ENABLED;
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_feature_test'), jwtSecret: randomBytes(48).toString('hex') });
    const original = (Reflect.getMetadata('imports', AppModule) as DynamicModule[]).find(value => value.module === FeatureIntegrationModule)!;
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideModule(original).useModule(FeatureIntegrationModule.register(true))
      .overrideProvider(Configuration).useValue(config)
      .overrideProvider(CalendarConfig).useValue(Object.assign(new CalendarConfig(), { enabled: false, redisUrl: process.env.CALENDAR_TEST_REDIS_URL }))
      .overrideProvider(AI_CONFIG).useValue(readAiConfig({ NODE_ENV: 'test', AI_PROVIDER: 'fake' })).compile();
    app = module.createNestApplication({ logger: false }); configureApp(app, config); await app.init();
    jobs = app.get(CloudJobsService); store = app.get(RagIndexRepository);
    app.get(DocumentJobHandlerRegistry).register(createRagIndexHandler(app.get<EmbeddingProvider>(EMBEDDING_PROVIDER), store), ['rag-index']);
    const redis = new Redis(process.env.CALENDAR_TEST_REDIS_URL!);
    try {
      await redis.set('lens-worker:singleton', 'synthetic-integration-owner', 'PX', 45_000);
      await redis.set('lens-worker:health', JSON.stringify({ owner: 'synthetic-integration-owner', running: true, at: Date.now(), maintenanceAgeMs: 0, purposes: ['rag-index'] }), 'PX', 30_000);
    } finally { redis.disconnect(); }
    const account = async () => (await request(app.getHttpServer()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
      .send({ email: `integration-${randomUUID()}@example.invalid`, password }).expect(201)).body;
    owner = await account(); other = await account();
  });
  afterAll(async () => {
    const redis = new Redis(process.env.CALENDAR_TEST_REDIS_URL!);
    try { await redis.del('lens-worker:singleton', 'lens-worker:health'); } finally { redis.disconnect(); }
    await app?.close(); await mongo?.stop(); delete process.env.LENS_CHAT_ENABLED; delete process.env.LENS_RAG_INDEX_ENABLED;
  });
  it('protects capabilities and chat, advertises eligible demo chat but keeps RAG quality gate off', async () => {
    await request(app.getHttpServer()).get('/v1/integrations/features').expect(401);
    await request(app.getHttpServer()).get('/v1/integrations/features/worker').expect(401);
    const workerHealth = (await request(app.getHttpServer()).get('/v1/integrations/features/worker').auth(owner.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(workerHealth).toEqual({ ready: false }); // API/Mongo ready is not proof of a consumer.
    const cap = (await request(app.getHttpServer()).get('/v1/integrations/features').auth(owner.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(cap).toMatchObject({ version: 1, chat: true, privateChat: false, ragIndex: true, ragAnswer: false, provider: { id: 'fake' } });
    await request(app.getHttpServer()).post('/v1/chat/stream').send({}).expect(401);
    const response = await request(app.getHttpServer()).post('/v1/chat/stream').auth(owner.accessToken, { type: 'bearer' })
      .send({ requestId: randomUUID(), conversationId: 'synthetic', prompt: 'Synthetic public hello', consent: { id: randomUUID(), disclosureVersion: 'integration-v1', dataClass: 'demo' } }).expect(200);
    expect(response.text).toContain('"type":"delta"'); expect(response.text).toContain('"type":"complete"');
  });
  it('refuses private prompts and RAG answering rather than using ordinary chat', async () => {
    const input = { requestId: randomUUID(), conversationId: 'synthetic', prompt: 'Synthetic query', consent: { id: randomUUID(), disclosureVersion: 'integration-v1', dataClass: 'private' } };
    await request(app.getHttpServer()).post('/v1/chat/stream').auth(owner.accessToken, { type: 'bearer' }).send(input).expect(403);
    await request(app.getHttpServer()).post('/v1/chat/stream').auth(owner.accessToken, { type: 'bearer' }).send({ ...input, requestId: randomUUID(),
      consent: { ...input.consent, dataClass: 'demo' }, rag: { documentId: 'missing-document', version: 1 } }).expect(503);
  });
  it('rejects disabled rollout or wrong consent without reserving quota', async () => {
    const input = manifest(JSON.stringify(batch(owner.user.id)));
    delete process.env.LENS_RAG_INDEX_ENABLED;
    await expect(jobs.create('disabled-owner', input)).rejects.toMatchObject({ status: 503 }); process.env.LENS_RAG_INDEX_ENABLED = 'true';
    await expect(jobs.create('disabled-owner', manifest('{}', 'v1'))).rejects.toMatchObject({ status: 503 });
    expect(await jobs.quotas.findOne({ _id: 'disabled-owner' })).toBeNull();
  });
  it('validates bounded JSON before processing, commits typed result/checksum and isolates owners', async () => {
    const source = batch(owner.user.id, 1, true), text = JSON.stringify(source); expect(text.length).toBeGreaterThan(50_000);
    const input = manifest(text), created = await jobs.create(owner.user.id, input);
    await jobs.upload(owner.user.id, created.jobId, input.files[0].fileId, Readable.from([text]));
    expect((await jobs.submit(owner.user.id, created.jobId)).accepted).toBe(true);
    await jobs.process(created.jobId, async () => {});
    const result = await jobs.result(owner.user.id, created.jobId);
    expect(result.output).toMatchObject({ kind: 'rag-index', documentId: source.documentId, version: 1, chunkCount: 13 });
    expect(result.checksum).toBe(digest(JSON.stringify(result.output)));
    expect(await store.find(owner.user.id, source.documentId, 1)).toBeDefined();
    await expect(jobs.result(other.user.id, created.jobId)).rejects.toMatchObject({ status: 404 });
    await request(app.getHttpServer()).get(`/v1/rag/indexes/${source.documentId}?version=1`).auth(other.accessToken, { type: 'bearer' }).expect(200, { status: 'missing' });
    expect((await jobs.remove(owner.user.id, created.jobId)).state).toBe('deleted'); expect(await store.find(owner.user.id, source.documentId, 1)).toBeUndefined();
  });
  it('rejects other-owner payload, malformed JSON and bad per-chunk checksum before handler', async () => {
    for (const [index, text] of [JSON.stringify(batch(other.user.id)), '{broken', JSON.stringify({ ...batch(owner.user.id), chunks: [{ chunkId: 'c', page: 1, text: 'demo', checksum: '0'.repeat(64) }] })].entries()) {
      const accountId = owner.user.id;
      const input = manifest(text), created = await jobs.create(accountId, input);
      await expect(jobs.upload(accountId, created.jobId, input.files[0].fileId, Readable.from([text]))).rejects.toMatchObject({ status: 422 });
      await jobs.remove(accountId, created.jobId);
    }
  });
  it('removes owned derived indexes within confirmed account deletion without affecting another owner', async () => {
    const source = batch(other.user.id), text = JSON.stringify(source), input = manifest(text), created = await jobs.create(other.user.id, input);
    await jobs.upload(other.user.id, created.jobId, input.files[0].fileId, Readable.from([text])); await jobs.submit(other.user.id, created.jobId); await jobs.process(created.jobId, async () => {});
    await request(app.getHttpServer()).delete('/v1/users/me').auth(other.accessToken, { type: 'bearer' }).send({ currentPassword: password }).expect(200);
    expect(await store.find(other.user.id, source.documentId, 1)).toBeUndefined();
    expect((await jobs.jobs.findOne({ _id: created.jobId }))?.state).toBe('deletion_pending');
    await request(app.getHttpServer()).get('/v1/integrations/features').auth(other.accessToken, { type: 'bearer' }).expect(401);
  });
  it('never publishes a typed handler result bound to a different document', async () => {
    const registry = new DocumentJobHandlerRegistry();
    registry.register({ kind: 'rag.index', version: 1, parse: input => input, parseResult: value => value,
      async run() { return { kind: 'rag-index', documentId: 'wrong-document', version: 1, chunkCount: 1,
        embeddingModel: 'synthetic:model', dimensions: 2, expiresAt: new Date(Date.now() + 60000).toISOString(), reused: false }; }, async cleanup() {} }, ['rag-index']);
    const isolated = new CloudJobsService(jobs.connection, registry, jobs.availability), text = JSON.stringify(batch(owner.user.id)), input = manifest(text);
    const created = await isolated.create(owner.user.id, input);
    await isolated.upload(owner.user.id, created.jobId, input.files[0].fileId, Readable.from([text])); await isolated.submit(owner.user.id, created.jobId);
    await isolated.process(created.jobId, async () => {});
    expect((await isolated.status(owner.user.id, created.jobId)).state).toBe('failed');
    await expect(isolated.result(owner.user.id, created.jobId)).rejects.toMatchObject({ status: 409 });
    expect((await isolated.remove(owner.user.id, created.jobId)).state).toBe('deleted');
  });
});
