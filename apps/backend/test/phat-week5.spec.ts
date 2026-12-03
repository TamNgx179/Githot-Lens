import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { mongo as driver, Types, type Connection } from 'mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { AiBudget, BudgetedEmbeddingProvider, DEFAULT_BUDGET } from '../src/features/ai/ai-budget.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import { createFallbackProvider } from '../src/features/ai/ai.module.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { GeminiAdapter } from '../src/features/ai/adapters/gemini.adapter.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { ProviderGate, RedisGateStore, UNKNOWN_RESET_MS, type ProviderGateStore } from '../src/features/ai/provider-gate.js';
import type { AiEvent, AiProvider, AiRequest } from '../src/features/ai/ai.types.js';
import { MemoryRagIndexStore, MongoRagIndexStore, type StoredRagIndex } from '../src/features/rag/rag-index.store.js';
import { sweepRagIndexes } from '../src/features/rag/rag-retriever.js';
import { markAdminMfaVerified } from './support/admin-mfa.js';

// AI is an optional module chosen at import time; this suite needs it for the admin gate endpoints.
process.env.LENS_CHAT_ENABLED = 'true';
process.env.AI_PROVIDER = 'fake';
delete process.env.REDIS_URL;
const { AppModule } = await import('../src/app.module.js');
const { Configuration } = await import('../src/infrastructure/config/configuration.module.js');
const { configureApp } = await import('../src/configure-app.js');
const { PUSH_DELIVERY } = await import('../src/features/notifications/adapters/push-delivery.js');
const { JobReadyPushDispatcher, PUSH_FRESH_MS, PUSH_MAX_ATTEMPTS } = await import('../src/features/notifications/job-ready-push.dispatcher.js');

type State = { blockedUntil: number; reason: 'RATE_LIMITED' | 'QUOTA_EXHAUSTED' };
/** Same contract as RedisGateStore, in memory, with a switch to simulate an outage. */
class SharedStore implements ProviderGateStore {
  readonly states = new Map<string, State>();
  down = false;
  private guard() { if (this.down) throw new Error('redis down'); }
  async load(key: string) { this.guard(); return this.states.get(key) ?? null; }
  async block(key: string, state: State) { this.guard(); const current = this.states.get(key); if (!current || current.blockedUntil < state.blockedUntil) this.states.set(key, state); }
  async clear(key: string) { this.guard(); this.states.delete(key); }
}
const signal = () => new AbortController().signal;
async function collect<T>(it: AsyncIterable<T>): Promise<T[]> { const out: T[] = []; for await (const x of it) out.push(x); return out; }
const ask = (extra: Partial<AiRequest> = {}): AiRequest => ({ requestId: 'request-0001', ownerId: 'u1', instructions: 'i', messages: [{ role: 'user', text: 'hi' }], ...extra });

describe('week 5: provider cooldown/quota shared by API and worker', () => {
  it('a 429 seen by one process stops the other; resume reopens both; a later smaller hint never shortens', async () => {
    let now = 1_000_000;
    const store = new SharedStore();
    const api = new ProviderGate(() => now, () => 0, store), worker = new ProviderGate(() => now, () => 0, store);
    await api.record(new AiProviderError('RATE_LIMITED', 'codex', '429', 120_000), 'm');
    await worker.sync('codex', 'm');
    expect(() => worker.check('codex', 'm')).toThrow(expect.objectContaining({ code: 'COOLDOWN', retryAfterMs: 120_000 }));
    await worker.record(new AiProviderError('RATE_LIMITED', 'codex', '429', 0), 'm');
    await api.sync('codex', 'm');
    expect(api.status('codex', 'm')).toMatchObject({ blocked: true, retryAt: new Date(now + 120_000) });
    // The block ends on its own in every process.
    now += 120_001; await worker.sync('codex', 'm');
    expect(() => worker.check('codex', 'm')).not.toThrow();
    // Quota without a known reset pauses until an operator resumes it (shared).
    await api.record(new AiProviderError('QUOTA_EXHAUSTED', 'codex', 'quota'), 'm');
    await worker.sync('codex', 'm');
    expect(() => worker.check('codex', 'm')).toThrow(expect.objectContaining({ code: 'QUOTA_EXHAUSTED' }));
    await api.resume('codex', 'm'); await worker.sync('codex', 'm');
    expect(() => worker.check('codex', 'm')).not.toThrow();
  });

  it('fails closed when the shared store is down, and a failed shared write never hides the provider error', async () => {
    const store = new SharedStore(), gate = new ProviderGate(Date.now, () => 0, store);
    const limited: AiProvider = { id: 'gemini', model: 'm', async *stream(): AsyncGenerator<AiEvent> { throw new AiProviderError('QUOTA_EXHAUSTED', 'gemini', 'x', 3_600_000); } };
    const config = readAiConfig({ AI_PROVIDER: 'fake' });
    store.down = true;
    await expect(collect(new AiGateway(new FakeAiAdapter(), config, gate).stream(ask(), signal()))).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(gate.resume('gemini', 'm')).rejects.toThrow();
    store.down = false;
    const gateway = new AiGateway(limited, config, gate);
    store.block = async () => { throw new Error('redis write failed'); };
    await expect(collect(gateway.stream(ask(), signal()))).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED' });
    expect(await gateway.gateStatus()).toEqual([expect.objectContaining({ id: 'gemini', role: 'primary', shared: true })]);
  });

  it('embeddings obey the same gate: after a Gemini 429 the provider is not called again', async () => {
    const store = new SharedStore(), api = new ProviderGate(Date.now, () => 0, store), worker = new ProviderGate(Date.now, () => 0, store);
    const inner = { id: 'gemini' as const, model: 'emb', embed: jest.fn(async (): Promise<number[][]> => { throw new AiProviderError('RATE_LIMITED', 'gemini', '429', 90_000); }) };
    const budget = new AiBudget(DEFAULT_BUDGET);
    await expect(new BudgetedEmbeddingProvider(inner, budget, 100, worker).embed(['a'], 'document', signal())).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // The API process (RAG question embedding) is refused before any provider call.
    await expect(new BudgetedEmbeddingProvider(inner, budget, 100, api).embed(['q'], 'query', signal())).rejects.toMatchObject({ code: 'COOLDOWN' });
    expect(inner.embed).toHaveBeenCalledTimes(1);
  });

  it('gateway reports and resumes the main and the backup provider', async () => {
    const gate = new ProviderGate();
    const backup: AiProvider = { id: 'gemini', model: 'flash', async *stream(): AsyncGenerator<AiEvent> { yield { type: 'complete', finishReason: 'stop', model: 'flash' }; } };
    const gateway = new AiGateway(new FakeAiAdapter(), readAiConfig({ AI_PROVIDER: 'fake' }), gate, undefined, backup);
    await gate.record(new AiProviderError('QUOTA_EXHAUSTED', 'gemini', 'x'), 'flash');
    expect(await gateway.gateStatus()).toEqual([
      { id: 'fake', model: 'fake-1', role: 'primary', shared: true, blocked: false, reason: null, retryAt: null },
      { id: 'gemini', model: 'flash', role: 'fallback', shared: true, blocked: true, reason: 'QUOTA_EXHAUSTED', retryAt: null },
    ]);
    expect(await gateway.resumeProvider('groq')).toBe(false);
    expect(await gateway.resumeProvider('gemini')).toBe(true);
    expect((await gateway.gateStatus())[1]).toMatchObject({ blocked: false });
  });

  it('Gemini can back up Codex only: explicit opt-in, key and chat model required, consent still per request', async () => {
    const codex = { AI_PROVIDER: 'codex', CODEX_MODEL: 'c', CODEX_AUTH_FILE: '/run/secrets/codex/auth.json' };
    expect(readAiConfig(codex).fallbackProvider).toBeNull();
    expect(() => readAiConfig({ ...codex, AI_FALLBACK_PROVIDER: 'gemini' })).toThrow('GEMINI_API_KEY');
    expect(() => readAiConfig({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm', AI_FALLBACK_PROVIDER: 'gemini' })).toThrow('codex');
    const enabled = readAiConfig({ ...codex, AI_FALLBACK_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'flash' });
    expect(createFallbackProvider(enabled)).toBeInstanceOf(GeminiAdapter);
    const primary: AiProvider = { id: 'codex', model: 'c', async *stream(): AsyncGenerator<AiEvent> { throw new AiProviderError('QUOTA_EXHAUSTED', 'codex', 'x', 3_600_000); } };
    let calls = 0;
    const backup: AiProvider = { id: 'gemini', model: 'flash', async *stream(): AsyncGenerator<AiEvent> { calls++; yield { type: 'complete', finishReason: 'stop', model: 'flash' }; } };
    const gateway = new AiGateway(primary, enabled, new ProviderGate(), undefined, backup);
    await expect(collect(gateway.stream(ask(), signal()))).rejects.toMatchObject({ code: 'QUOTA_EXHAUSTED' });
    expect(calls).toBe(0);
    // Second call: Codex is paused by the gate (no provider call) and the consented request moves to Gemini.
    expect((await collect(gateway.stream(ask({ consentedProviders: ['gemini'] }), signal()))).at(-1)).toMatchObject({ type: 'complete', model: 'flash' });
    expect(calls).toBe(1);
  });
});

// Runs under `npm run api:test` (isolated Redis); skipped when only jest is run without Docker.
const redisUrl = process.env.CALENDAR_TEST_REDIS_URL;
(redisUrl ? describe : describe.skip)('RedisGateStore (real Redis)', () => {
  const stores: RedisGateStore[] = [];
  const open = () => { const store = new RedisGateStore(redisUrl!); stores.push(store); return store; };
  afterAll(() => { for (const store of stores) store.disconnect(); });

  it('keeps the later block, expires on its own, caps an unknown reset and clears on resume', async () => {
    const key = `test:${randomUUID()}`, a = open(), b = open(), now = Date.now();
    expect(await a.load(key)).toBeNull();
    await a.block(key, { blockedUntil: now + 60_000, reason: 'RATE_LIMITED' }, now);
    await b.block(key, { blockedUntil: now + 5_000, reason: 'RATE_LIMITED' }, now);
    expect(await b.load(key)).toEqual({ blockedUntil: now + 60_000, reason: 'RATE_LIMITED' });
    await b.block(key, { blockedUntil: Infinity, reason: 'QUOTA_EXHAUSTED' }, now);
    await a.block(key, { blockedUntil: now + 90_000, reason: 'RATE_LIMITED' }, now);
    expect(await a.load(key)).toEqual({ blockedUntil: Infinity, reason: 'QUOTA_EXHAUSTED' });
    const { Redis } = await import('ioredis');
    const raw = new Redis(redisUrl!);
    try {
      const ttl = await raw.pttl(`lens-ai:gate:${key}`);
      expect(ttl).toBeGreaterThan(UNKNOWN_RESET_MS - 60_000); expect(ttl).toBeLessThanOrEqual(UNKNOWN_RESET_MS);
    } finally { raw.disconnect(); }
    await a.clear(key);
    expect(await b.load(key)).toBeNull();
    const short = `test:${randomUUID()}`;
    await a.block(short, { blockedUntil: Date.now() + 150, reason: 'RATE_LIMITED' }, Date.now());
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(await b.load(short)).toBeNull();
  });

  it('two gates on the same Redis share one state', async () => {
    const model = `m-${randomUUID()}`;
    const api = new ProviderGate(Date.now, () => 0, open()), worker = new ProviderGate(Date.now, () => 0, open());
    await worker.record(new AiProviderError('RATE_LIMITED', 'gemini', '429', 60_000), model);
    await api.sync('gemini', model);
    expect(api.status('gemini', model)).toMatchObject({ blocked: true, reason: 'RATE_LIMITED' });
    await api.resume('gemini', model); await worker.sync('gemini', model);
    expect(worker.status('gemini', model)).toEqual({ blocked: false });
  });
});

const password = 'Synthetic-week5-password!';
describe('week 5 with a real Mongo replica set: push retry/dedupe, sign-out, RAG sweep, admin gate', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, db: driver.Db;
  const delivery = { prepare: jest.fn(), sendJobReady: jest.fn<(token: string, jobId: string) => Promise<'sent' | 'invalid-token'>>() };
  const http = () => request(app.getHttpServer());
  const account = async () => (await http().post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `week5-${randomUUID()}@example.invalid`, password }).expect(201)).body as { accessToken: string; refreshToken: string; user: { id: string } };
  const bearer = (user: { accessToken: string }) => ({ Authorization: `Bearer ${user.accessToken}` });
  const devices = async (userId: string) => ((await db.collection('users').findOne({ _id: new Types.ObjectId(userId) }))?.pushDevices ?? []) as { token: string }[];
  const register = async (user: { accessToken: string }) => {
    const token = 'synthetic_fcm_token_' + randomUUID().replace(/-/g, '');
    await http().post('/v1/notifications/devices').set(bearer(user)).send({ installationId: randomUUID(), token }).expect(201);
    return token;
  };
  async function subscriber(count = 1) {
    const user = await account(), tokens: string[] = [];
    for (let i = 0; i < count; i++) tokens.push(await register(user));
    await db.collection('users').updateOne({ _id: new Types.ObjectId(user.user.id) }, { $set: { pushEnabled: true } });
    return { ...user, tokens };
  }
  async function completion(ownerId: string, age = 0) {
    const jobId = randomUUID(), now = Date.now();
    await db.collection('document_jobs').insertOne({ _id: jobId, ownerId, generation: 1, state: 'succeeded', manifest: { clientRequestId: randomUUID() }, createdAt: new Date(now) } as never);
    await db.collection('document_job_completions').insertOne({ jobId, generation: 1, ownerId, resultVersion: 3, createdAt: new Date(now - age) });
    return jobId;
  }
  const pushState = async (jobId: string) => (await db.collection('document_job_completions').findOne({ jobId }))?.push;
  const due = (jobId: string) => db.collection('document_job_completions').updateOne({ jobId }, { $set: { 'push.nextAt': new Date(Date.now() - 1) } });
  const dispatcher = () => app.get(JobReadyPushDispatcher);

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_week5_test'), jwtSecret: randomBytes(48).toString('base64url') });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(config)
      .overrideProvider(PUSH_DELIVERY).useValue(delivery).compile();
    app = module.createNestApplication({ logger: false }); configureApp(app, config); await app.init();
    db = app.get<Connection>(getConnectionToken()).db!;
    process.env.FCM_ENABLED = 'true';
  });
  afterAll(async () => { await app?.close(); await mongo?.stop(); delete process.env.FCM_ENABLED; });
  beforeEach(async () => { delivery.prepare.mockReset(); delivery.sendJobReady.mockReset(); await db.collection('document_job_completions').deleteMany({}); });

  describe('job-ready push', () => {
    it('transient failure is retried with backoff and only for the device that was not reached', async () => {
      const user = await subscriber(2), jobId = await completion(user.user.id), [first, second] = user.tokens;
      delivery.sendJobReady.mockImplementation(async (token) => { if (token === second) throw new Error('fcm 503'); return 'sent'; });
      expect(await dispatcher().drain()).toMatchObject({ retry: 1, sent: 0, failed: 0 });
      const waiting = await pushState(jobId);
      expect(waiting).toMatchObject({ state: 'retry', attempts: 1, sent: 1, code: 'PUSH_TEMPORARILY_UNAVAILABLE' });
      expect(+waiting.nextAt).toBeGreaterThan(Date.now() + 20_000);
      expect(JSON.stringify(waiting)).not.toContain(first);
      // Not due yet: nothing is sent, however often the worker drains.
      await dispatcher().drain(); await dispatcher().drain();
      expect(delivery.sendJobReady).toHaveBeenCalledTimes(2);
      delivery.sendJobReady.mockClear(); delivery.sendJobReady.mockResolvedValue('sent');
      await due(jobId);
      expect(await dispatcher().drain()).toMatchObject({ sent: 1 });
      expect(delivery.sendJobReady.mock.calls.map(call => call[0])).toEqual([second]);
      expect(await pushState(jobId)).toMatchObject({ state: 'sent', sent: 2, attempts: 2 });
      await dispatcher().drain(); expect(delivery.sendJobReady).toHaveBeenCalledTimes(1);
    });

    it('gives up after the attempt limit or when the result is no longer fresh; the job stays succeeded (BR-20)', async () => {
      const user = await subscriber(), jobId = await completion(user.user.id);
      delivery.sendJobReady.mockRejectedValue(new Error('fcm down'));
      for (let attempt = 1; attempt < PUSH_MAX_ATTEMPTS; attempt++) {
        expect(await dispatcher().drain()).toMatchObject({ retry: 1 });
        await due(jobId);
      }
      expect(await dispatcher().drain()).toMatchObject({ failed: 1 });
      expect(await pushState(jobId)).toMatchObject({ state: 'failed', attempts: PUSH_MAX_ATTEMPTS, code: 'PUSH_TEMPORARILY_UNAVAILABLE' });
      expect(delivery.sendJobReady).toHaveBeenCalledTimes(PUSH_MAX_ATTEMPTS);
      expect((await db.collection('document_jobs').findOne({ _id: jobId } as never))?.state).toBe('succeeded');
      // A retry that outlives the freshness window is closed, never sent late.
      const late = await completion(user.user.id);
      expect(await dispatcher().drain()).toMatchObject({ retry: 1 });
      await db.collection('document_job_completions').updateOne({ jobId: late }, { $set: { createdAt: new Date(Date.now() - PUSH_FRESH_MS - 1000), 'push.nextAt': new Date(0) } });
      delivery.sendJobReady.mockClear();
      expect(await dispatcher().drain()).toMatchObject({ failed: 1 });
      expect(await pushState(late)).toMatchObject({ state: 'failed', code: 'RETRY_EXPIRED' });
      expect(delivery.sendJobReady).not.toHaveBeenCalled();
    });

    it('expired registration and a token FCM rejects are unbound, not retried', async () => {
      const user = await subscriber(2), [old, dead] = user.tokens;
      await db.collection('users').updateOne({ _id: new Types.ObjectId(user.user.id), 'pushDevices.token': old }, { $set: { 'pushDevices.$.updatedAt': new Date(Date.now() - 31 * 86_400_000) } });
      delivery.sendJobReady.mockResolvedValue('invalid-token');
      const jobId = await completion(user.user.id);
      expect(await dispatcher().drain()).toMatchObject({ skipped: 1, retry: 0 });
      expect(delivery.sendJobReady.mock.calls.map(call => call[0])).toEqual([dead]);
      expect(await pushState(jobId)).toMatchObject({ state: 'skipped', code: 'NO_ELIGIBLE_DEVICE' });
      expect(await devices(user.user.id)).toEqual([]);
    });
  });

  describe('signed-out users', () => {
    it('sign-out unbinds that device at once; other sessions keep theirs; nothing is sent to the signed-out phone', async () => {
      const first = await subscriber();
      const second = (await http().post('/v1/auth/login').set('X-Lens-Client', 'mobile').send({ email: (await db.collection('users').findOne({ _id: new Types.ObjectId(first.user.id) }))!.normalizedEmail, password }).expect(201)).body as typeof first;
      const kept = await register(second);
      await http().post('/v1/auth/logout').set('X-Lens-Client', 'mobile').send({ refreshToken: first.refreshToken }).expect(201);
      expect((await devices(first.user.id)).map(d => d.token)).toEqual([kept]);
      delivery.sendJobReady.mockResolvedValue('sent');
      await completion(first.user.id);
      expect(await dispatcher().drain()).toMatchObject({ sent: 1 });
      expect(delivery.sendJobReady.mock.calls.map(call => call[0])).toEqual([kept]);
    });

    it('a revoked session without sign-out call (expired/stolen token path) is unbound at the next send; sign-out everywhere clears all devices', async () => {
      const user = await subscriber(), jobId = await completion(user.user.id);
      await db.collection('auth_sessions').updateMany({ userId: user.user.id }, { $set: { revokedAt: new Date() } });
      await db.collection('authsessions').updateMany({ userId: user.user.id }, { $set: { revokedAt: new Date() } });
      expect(await dispatcher().drain()).toMatchObject({ skipped: 1 });
      expect(delivery.sendJobReady).not.toHaveBeenCalled();
      expect(await pushState(jobId)).toMatchObject({ state: 'skipped', code: 'NO_ELIGIBLE_DEVICE' });
      expect(await devices(user.user.id)).toEqual([]);
      const everywhere = await subscriber(2);
      await http().post('/v1/auth/logout-all').set('X-Lens-Client', 'mobile').set(bearer(everywhere)).expect(201);
      expect(await devices(everywhere.user.id)).toEqual([]);
    });
  });

  describe('expired RAG indexes', () => {
    const index = (overrides: Partial<StoredRagIndex> & { documentId: string }): StoredRagIndex & { _id: string } => ({
      _id: `owner-a:${overrides.documentId}:1`, ownerId: 'owner-a', version: 1, consentId: 'consent-1', embeddingModel: 'fake:fake-1', dimensions: 2,
      createdAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000), entries: [{ chunkId: 'c1', page: 1, text: 'synthetic', vector: [1, 0] }],
      contentHash: 'h', writer: { jobId: 'job-1', generation: 1 }, ...overrides });

    it('sweep removes expired and model-orphaned indexes in bounded batches and keeps live ones', async () => {
      const store = new MongoRagIndexStore(db);
      await store.indexes.deleteMany({});
      const past = new Date(Date.now() - 1000);
      await store.indexes.insertMany([
        index({ documentId: 'live' }), index({ documentId: 'expired-1', expiresAt: past }), index({ documentId: 'expired-2', expiresAt: past }),
        index({ documentId: 'expired-3', expiresAt: past }), index({ documentId: 'old-model', embeddingModel: 'gemini:retired-embedding' }),
      ]);
      // Reads already hide expired data before any cleanup ran.
      const reader = await account();
      expect((await http().get('/v1/rag/indexes/expired-1?version=1').set(bearer(reader)).expect(200)).body).toEqual({ status: 'missing' });
      expect(await store.sweep(new Date(), undefined, 2)).toEqual({ expired: 2, staleModel: 0 });
      expect(await sweepRagIndexes(store, new FakeAiAdapter())).toEqual({ expired: 1, staleModel: 1 });
      expect((await store.indexes.find({}).toArray()).map(d => d.documentId)).toEqual(['live']);
      expect(await sweepRagIndexes(store, null)).toEqual({ expired: 0, staleModel: 0 });
      await store.indexes.deleteMany({});
    });

    it('memory store follows the same sweep rules', async () => {
      const store = new MemoryRagIndexStore();
      const { _id: _a, ...live } = index({ documentId: 'live' });
      const { _id: _b, ...gone } = index({ documentId: 'gone', expiresAt: new Date(0) });
      const { _id: _c, ...orphan } = index({ documentId: 'orphan', embeddingModel: 'gemini:retired' });
      for (const item of [live, gone, orphan]) store.items.set(`${item.ownerId}:${item.documentId}:1`, item);
      expect(await sweepRagIndexes(store, new FakeAiAdapter())).toEqual({ expired: 1, staleModel: 1 });
      expect([...store.items.values()].map(v => v.documentId)).toEqual(['live']);
    });
  });

  describe('admin: provider pause and cleanup evidence', () => {
    const grant = async (userId: string, roles: string[]) => {
      await db.collection('users').updateOne({ _id: new Types.ObjectId(userId) }, { $set: { roles } });
      await markAdminMfaVerified(db, userId); // admin routes need TOTP (week 6); the factor itself: admin-mfa.spec.ts
    };
    it('status shows the gate and RAG counts; only an operator resumes, with a reason and an audit row', async () => {
      const operator = await account(), viewer = await account(), user = await account();
      await grant(operator.user.id, ['operator']); await grant(viewer.user.id, ['viewer']);
      await db.collection('rag_indexes').insertOne({ _id: 'o:d:1', ownerId: 'o', documentId: 'd', version: 1, expiresAt: new Date(Date.now() - 1000) } as never);
      await app.get(ProviderGate, { strict: false }).record(new AiProviderError('QUOTA_EXHAUSTED', 'fake', 'SYNTHETIC_PROVIDER_TEXT'), 'fake-1');
      const status = (await http().get('/v1/admin/status').set(bearer(viewer)).expect(200)).body;
      expect(status.ai.gate).toEqual([{ id: 'fake', model: 'fake-1', role: 'primary', shared: true, blocked: true, reason: 'QUOTA_EXHAUSTED', retryAt: null }]);
      expect(status.rag).toEqual({ ok: true, live: 0, expiredPendingCleanup: 1 });
      expect(JSON.stringify(status)).not.toContain('SYNTHETIC_PROVIDER_TEXT');
      const url = '/v1/admin/ai/providers/fake/resume';
      await http().post(url).send({ reason: 'Quota restored' }).expect(401);
      await http().post(url).set(bearer(user)).send({ reason: 'Quota restored' }).expect(403);
      await http().post(url).set(bearer(viewer)).send({ reason: 'Quota restored' }).expect(403);
      await http().post(url).set(bearer(operator)).send({ reason: 'ok' }).expect(400);
      await http().post('/v1/admin/ai/providers/groq/resume').set(bearer(operator)).send({ reason: 'Quota restored' }).expect(404);
      expect((await http().get('/v1/admin/status').set(bearer(viewer)).expect(200)).body.ai.gate[0].blocked).toBe(true);
      expect((await http().post(url).set(bearer(operator)).send({ reason: 'Quota restored at provider' }).expect(200)).body).toEqual({ provider: 'fake', model: 'fake-1', blocked: false });
      expect((await http().get('/v1/admin/status').set(bearer(viewer)).expect(200)).body.ai.gate[0].blocked).toBe(false);
      const audit = (await http().get('/v1/admin/audit').set(bearer(viewer)).expect(200)).body.items;
      expect(audit[0]).toMatchObject({ action: 'ai.resume', target: 'fake:fake-1', actorId: operator.user.id, reason: 'Quota restored at provider',
        before: { blocked: true, reason: 'QUOTA_EXHAUSTED', retryAt: null }, after: { blocked: false } });
      await db.collection('rag_indexes').deleteMany({});
    });
  });
});
