import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { mongo as driver, Types, type Connection } from 'mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { PUSH_DELIVERY } from '../src/features/notifications/adapters/push-delivery.js';
import { JobReadyPushDispatcher, PUSH_CLAIM_MS, PUSH_FRESH_MS } from '../src/features/notifications/job-ready-push.dispatcher.js';
import { FeatureFlagsService, FLAG_FRESH_MS, FLAG_STALE_MS } from '../src/features/feature-flags/services/feature-flags.service.js';
import { REPORT_LIMITS } from '../src/features/reports/dto/create-report.dto.js';
import { markAdminMfaVerified } from './support/admin-mfa.js';

const password = 'Synthetic-admin-week4-password!';
describe('Phát week 4: admin RBAC/flags/audit, AI reports and job-ready push (real Mongo replica set)', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, db: driver.Db;
  const delivery = { prepare: jest.fn(), sendJobReady: jest.fn<(token: string, jobId: string) => Promise<'sent' | 'invalid-token'>>() };
  const http = () => request(app.getHttpServer());
  const account = async () => (await http().post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `week4-${randomUUID()}@example.invalid`, password }).expect(201)).body as { accessToken: string; user: { id: string } };
  const grant = async (userId: string, roles: string[]) => {
    await db.collection('users').updateOne({ _id: new Types.ObjectId(userId) }, { $set: { roles } });
    await markAdminMfaVerified(db, userId); // admin routes need TOTP (week 6); the factor itself: admin-mfa.spec.ts
  };
  const flags = () => app.get(FeatureFlagsService);
  const report = (extra: Record<string, unknown> = {}) => ({ clientReportId: randomUUID(), kind: 'ai-answer', reason: 'incorrect',
    excerpt: 'Synthetic answer: phòng thi là A1.', consentVersion: 'report-v1', ...extra });

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_week4_test'), jwtSecret: randomBytes(48).toString('base64url') });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(config)
      .overrideProvider(PUSH_DELIVERY).useValue(delivery).compile();
    app = module.createNestApplication({ logger: false }); configureApp(app, config); await app.init();
    db = app.get<Connection>(getConnectionToken()).db!;
  });
  afterAll(async () => { await app?.close(); await mongo?.stop(); delete process.env.FCM_ENABLED; });
  beforeEach(() => { delivery.prepare.mockReset(); delivery.sendJobReady.mockReset(); flags().now = Date.now; });

  describe('RBAC', () => {
    it('401 without a session, 403 for ordinary users, read-only for viewer, write for operator', async () => {
      await http().get('/v1/admin/me').expect(401);
      const user = await account(), viewer = await account(), operator = await account();
      await grant(viewer.user.id, ['user', 'viewer']); await grant(operator.user.id, ['user', 'operator']);
      for (const path of ['/v1/admin/me', '/v1/admin/status', '/v1/admin/flags', '/v1/admin/audit', '/v1/admin/reports'])
        await http().get(path).auth(user.accessToken, { type: 'bearer' }).expect(403);
      expect((await http().get('/v1/admin/me').auth(viewer.accessToken, { type: 'bearer' }).expect(200)).body).toMatchObject({ roles: ['viewer'], canWrite: false });
      expect((await http().get('/v1/admin/me').auth(operator.accessToken, { type: 'bearer' }).expect(200)).body).toMatchObject({ roles: ['operator'], canWrite: true });
      await http().patch('/v1/admin/flags/chat').auth(viewer.accessToken, { type: 'bearer' }).send({ enabled: false, expectedRevision: 0, reason: 'viewer try' }).expect(403);
      // Roles are re-read per request: revoking takes effect without waiting for token expiry.
      await grant(operator.user.id, ['user']);
      await http().get('/v1/admin/flags').auth(operator.accessToken, { type: 'bearer' }).expect(403);
    });
    it('registration and profile updates cannot grant admin roles', async () => {
      const user = await account();
      await http().patch('/v1/users/me').auth(user.accessToken, { type: 'bearer' }).send({ roles: ['owner'] }).expect(400);
      expect((await db.collection('users').findOne({ _id: new Types.ObjectId(user.user.id) }))?.roles).toEqual(['user']);
    });
    it('status is read-only metadata with no user content or credentials', async () => {
      const viewer = await account(); await grant(viewer.user.id, ['viewer']);
      const body = (await http().get('/v1/admin/status').auth(viewer.accessToken, { type: 'bearer' }).expect(200)).body;
      expect(body).toMatchObject({ version: 1, database: { ok: true }, worker: { ready: false }, jobs: { ok: true }, reports: { ok: true } });
      expect(JSON.stringify(body)).not.toMatch(/mongodb:|redis:|@example|Bearer|password/i);
    });
  });

  describe('feature flags', () => {
    it('compare-and-set with audit; stale revision is 409 and does not overwrite', async () => {
      const operator = await account(); await grant(operator.user.id, ['operator']);
      const patch = (body: object) => http().patch('/v1/admin/flags/ragAnswer').auth(operator.accessToken, { type: 'bearer' }).send(body);
      await patch({ enabled: false, expectedRevision: 0 }).expect(400); // reason is mandatory
      await patch({ enabled: false, expectedRevision: 0, reason: 'x' }).expect(400);
      await http().patch('/v1/admin/flags/unknown').auth(operator.accessToken, { type: 'bearer' }).send({ enabled: false, expectedRevision: 0, reason: 'unknown key' }).expect(404);
      expect((await patch({ enabled: false, expectedRevision: 0, reason: 'Quality gate failed' }).expect(200)).body).toMatchObject({ key: 'ragAnswer', enabled: false, revision: 1 });
      expect((await patch({ enabled: true, expectedRevision: 0, reason: 'Stale editor' }).expect(409)).body).toMatchObject({ code: 'FLAG_REVISION_CONFLICT' });
      const listed = (await http().get('/v1/admin/flags').auth(operator.accessToken, { type: 'bearer' }).expect(200)).body.items;
      expect(listed.find((item: { key: string }) => item.key === 'ragAnswer')).toMatchObject({ enabled: false, revision: 1, updatedBy: operator.user.id });
      const audit = (await http().get('/v1/admin/audit').auth(operator.accessToken, { type: 'bearer' }).expect(200)).body.items;
      expect(audit[0]).toMatchObject({ action: 'flag.update', target: 'ragAnswer', actorId: operator.user.id, before: { enabled: true, revision: 0 },
        after: { enabled: false, revision: 1 }, reason: 'Quality gate failed' });
      await patch({ enabled: true, expectedRevision: 1, reason: 'Re-enable after review' }).expect(200);
    });
    it('cloudJobs/purpose flags block only new work; flags never enable unconfigured features', async () => {
      const operator = await account(), user = await account(); await grant(operator.user.id, ['owner']);
      const set = async (key: string, enabled: boolean) => {
        const current = (await http().get('/v1/admin/flags').auth(operator.accessToken, { type: 'bearer' }).expect(200)).body.items.find((item: { key: string }) => item.key === key);
        await http().patch('/v1/admin/flags/' + key).auth(operator.accessToken, { type: 'bearer' }).send({ enabled, expectedRevision: current.revision, reason: 'test toggle' }).expect(200);
      };
      await set('cloudJobs', false);
      const created = await http().post('/v1/document-jobs').auth(user.accessToken, { type: 'bearer' }).send({ purpose: 'extract-text' }).expect(503);
      expect(created.body).toMatchObject({ code: 'FEATURE_DISABLED', feature: 'cloudJobs' });
      await http().get('/v1/document-jobs/capabilities').auth(user.accessToken, { type: 'bearer' }).expect(200); // read paths stay open
      await http().post('/v1/document-jobs').send({}).expect(401); // auth still runs first
      await set('cloudJobs', true); await set('calendarDraft', false);
      expect((await http().post('/v1/document-jobs').auth(user.accessToken, { type: 'bearer' }).send({ purpose: 'calendar-draft' }).expect(503)).body).toMatchObject({ feature: 'calendarDraft' });
      // extract-text passes the flag gate and reaches normal manifest validation.
      const passed = await http().post('/v1/document-jobs').auth(user.accessToken, { type: 'bearer' }).send({ purpose: 'extract-text' });
      expect(passed.body.code).not.toBe('FEATURE_DISABLED');
      await set('calendarDraft', true);
      const capabilities = (await http().get('/v1/integrations/features').auth(user.accessToken, { type: 'bearer' }).expect(200)).body;
      expect(capabilities).toMatchObject({ chat: false, ragIndex: false, calendarDraft: false }); // env not configured: flags on cannot enable
    });
    it('reader caches briefly, keeps the last value through short outages, then fails closed', async () => {
      const service = flags();
      let now = Date.now(); service.now = () => now;
      expect(await service.isEnabled('chat')).toBe(true);
      const original = service.flags.find.bind(service.flags);
      (service.flags as unknown as { find: unknown }).find = () => { throw new Error('db down'); };
      try {
        now += FLAG_FRESH_MS + 1; expect(await service.isEnabled('chat')).toBe(true);
        now += FLAG_STALE_MS; expect(await service.isEnabled('chat')).toBe(false);
        await expect(service.assert('chat')).rejects.toMatchObject({ response: { code: 'FEATURE_DISABLED' } });
      } finally { (service.flags as unknown as { find: unknown }).find = original; }
      now += FLAG_FRESH_MS + 1; expect(await service.isEnabled('chat')).toBe(true);
    });
  });

  describe('AI reports', () => {
    it('receipt, idempotent resend, validation and no conversation fields', async () => {
      const user = await account();
      await http().post('/v1/reports').send(report()).expect(401);
      const body = report();
      const first = (await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(body).expect(201)).body;
      expect(first).toMatchObject({ status: 'received', duplicate: false }); expect(first.receiptId).toMatch(/^R-[0-9A-Z]{10}$/);
      expect((await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(body).expect(201)).body).toMatchObject({ receiptId: first.receiptId, duplicate: true });
      for (const bad of [report({ excerpt: 'x'.repeat(REPORT_LIMITS.excerptChars + 1) }), report({ consentVersion: 'v0' }), report({ reason: 'spam' }),
        report({ conversation: [{ prompt: 'all history' }] }), report({ excerpt: '' }), report({ clientReportId: 'not-a-uuid' })])
        await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(bad).expect(400);
      const stored = await db.collection('ai_reports').findOne({ _id: first.receiptId } as never);
      expect(Object.keys(stored!).sort()).toEqual(['_id', 'clientReportId', 'consentVersion', 'createdAt', 'excerpt', 'kind', 'model', 'note', 'ownerId', 'purgeAt', 'reason', 'status']);
    });
    it('per-owner daily limit returns 429 without affecting other users', async () => {
      const user = await account(), other = await account();
      for (let index = 0; index < REPORT_LIMITS.perOwnerPerDay; index++)
        await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(report()).expect(201);
      expect((await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(report()).expect(429)).body).toMatchObject({ code: 'REPORT_RATE_LIMIT' });
      await http().post('/v1/reports').auth(other.accessToken, { type: 'bearer' }).send(report()).expect(201);
    });
    it('admin triage: pseudonymous list, single transition, audit without excerpt; deleted with the account', async () => {
      const user = await account(), viewer = await account(), operator = await account();
      await grant(viewer.user.id, ['viewer']); await grant(operator.user.id, ['operator']);
      const { receiptId } = (await http().post('/v1/reports').auth(user.accessToken, { type: 'bearer' }).send(report({ note: 'Sai phòng' })).expect(201)).body;
      const items = (await http().get('/v1/admin/reports').auth(viewer.accessToken, { type: 'bearer' }).expect(200)).body.items;
      const item = items.find((row: { id: string }) => row.id === receiptId);
      expect(item).toMatchObject({ status: 'open', reason: 'incorrect', note: 'Sai phòng' }); expect(item.ownerRef).toMatch(/^[0-9a-f]{10}$/);
      expect(JSON.stringify(items)).not.toContain(user.user.id);
      await http().patch('/v1/admin/reports/' + receiptId).auth(viewer.accessToken, { type: 'bearer' }).send({ status: 'reviewed', reason: 'viewer try' }).expect(403);
      await http().patch('/v1/admin/reports/' + receiptId).auth(operator.accessToken, { type: 'bearer' }).send({ status: 'reviewed', reason: 'Confirmed wrong room' }).expect(200);
      await http().patch('/v1/admin/reports/' + receiptId).auth(operator.accessToken, { type: 'bearer' }).send({ status: 'dismissed', reason: 'Second click' }).expect(409);
      await http().patch('/v1/admin/reports/R-0000000000').auth(operator.accessToken, { type: 'bearer' }).send({ status: 'reviewed', reason: 'missing one' }).expect(404);
      const audit = await db.collection('admin_audit').findOne({ action: 'report.triage', target: receiptId });
      expect(audit).toMatchObject({ actorId: operator.user.id, after: { status: 'reviewed' } }); expect(JSON.stringify(audit)).not.toContain('phòng thi');
      await http().delete('/v1/users/me').auth(user.accessToken, { type: 'bearer' }).send({ currentPassword: password }).expect(200);
      expect(await db.collection('ai_reports').countDocuments({ ownerId: user.user.id })).toBe(0);
    });
  });

  describe('job-ready push outbox drain (worker only)', () => {
    const dispatcher = () => app.get(JobReadyPushDispatcher);
    async function completion(ownerId: string, options: { state?: string; age?: number; push?: object } = {}) {
      const jobId = randomUUID(), now = Date.now();
      await db.collection('document_jobs').insertOne({ _id: jobId, ownerId, generation: 1, state: options.state ?? 'succeeded', manifest: { clientRequestId: randomUUID() }, createdAt: new Date(now) } as never);
      await db.collection('document_job_completions').insertOne({ jobId, generation: 1, ownerId, resultVersion: 3, createdAt: new Date(now - (options.age ?? 0)), ...(options.push ? { push: options.push } : {}) });
      return jobId;
    }
    const pushState = async (jobId: string) => (await db.collection('document_job_completions').findOne({ jobId }))?.push;
    async function subscriber() {
      const user = await account();
      await http().post('/v1/notifications/devices').auth(user.accessToken, { type: 'bearer' })
        .send({ installationId: randomUUID(), token: 'synthetic_fcm_token_' + randomUUID().replace(/-/g, '') }).expect(201);
      await db.collection('users').updateOne({ _id: new Types.ObjectId(user.user.id) }, { $set: { pushEnabled: true } });
      return user;
    }
    beforeEach(async () => { await db.collection('document_job_completions').deleteMany({}); });

    it('FCM not configured: marks fresh completions skipped so enabling later cannot blast them', async () => {
      delete process.env.FCM_ENABLED;
      const user = await subscriber(), jobId = await completion(user.user.id);
      expect(await dispatcher().drain()).toMatchObject({ skipped: 1, sent: 0 });
      expect(await pushState(jobId)).toMatchObject({ state: 'skipped', code: 'PUSH_NOT_CONFIGURED' });
      process.env.FCM_ENABLED = 'true'; delivery.sendJobReady.mockResolvedValue('sent');
      expect(await dispatcher().drain()).toMatchObject({ sent: 0 }); expect(delivery.sendJobReady).not.toHaveBeenCalled();
    });
    it('sends once per committed result with metadata only; never twice', async () => {
      process.env.FCM_ENABLED = 'true'; delivery.sendJobReady.mockResolvedValue('sent');
      const user = await subscriber(), jobId = await completion(user.user.id);
      expect(await dispatcher().drain()).toMatchObject({ sent: 1 });
      expect(delivery.sendJobReady).toHaveBeenCalledTimes(1);
      expect(delivery.sendJobReady.mock.calls[0]![1]).toBe(jobId);
      expect(await pushState(jobId)).toMatchObject({ state: 'sent', sent: 1 });
      await dispatcher().drain(); expect(delivery.sendJobReady).toHaveBeenCalledTimes(1);
    });
    it('cancelled/deleted job after commit, stale completion and interrupted claim are never (re)sent', async () => {
      process.env.FCM_ENABLED = 'true'; delivery.sendJobReady.mockResolvedValue('sent');
      const user = await subscriber();
      const cancelled = await completion(user.user.id, { state: 'deletion_pending' });
      const old = await completion(user.user.id, { age: PUSH_FRESH_MS + 1000 });
      const stuck = await completion(user.user.id, { push: { state: 'sending', at: new Date(Date.now() - PUSH_CLAIM_MS - 1000) } });
      expect(await dispatcher().drain()).toMatchObject({ sent: 0, skipped: 1, stale: 1, unknown: 1 });
      expect(await pushState(cancelled)).toMatchObject({ state: 'skipped', code: 'JOB_NOT_READY' });
      expect(await pushState(old)).toMatchObject({ state: 'stale' });
      expect(await pushState(stuck)).toMatchObject({ state: 'unknown' });
      expect(delivery.sendJobReady).not.toHaveBeenCalled();
    });
    it('provider failure marks the push failed but leaves the job succeeded (BR-20); opted-out users get nothing', async () => {
      process.env.FCM_ENABLED = 'true'; delivery.sendJobReady.mockRejectedValue(Object.assign(new Error('fcm down'), { code: 'messaging/internal-error' }));
      const user = await subscriber(), jobId = await completion(user.user.id);
      // Week 5: a transient failure is scheduled for a bounded retry (see phat-week5.spec.ts); the job is untouched either way.
      expect(await dispatcher().drain()).toMatchObject({ retry: 1, failed: 0 });
      expect(await pushState(jobId)).toMatchObject({ state: 'retry', attempts: 1 });
      expect((await db.collection('document_jobs').findOne({ _id: jobId } as never))?.state).toBe('succeeded');
      const optedOut = await account(), quiet = await completion(optedOut.user.id);
      delivery.sendJobReady.mockReset();
      expect(await dispatcher().drain()).toMatchObject({ skipped: 1 });
      expect(await pushState(quiet)).toMatchObject({ state: 'skipped', code: 'NO_ELIGIBLE_DEVICE' });
      expect(delivery.sendJobReady).not.toHaveBeenCalled();
    });
    it('admin kill switch: push flag off skips instead of queueing', async () => {
      process.env.FCM_ENABLED = 'true'; delivery.sendJobReady.mockResolvedValue('sent');
      const operator = await account(); await grant(operator.user.id, ['operator']);
      const current = (await http().get('/v1/admin/flags').auth(operator.accessToken, { type: 'bearer' }).expect(200)).body.items.find((item: { key: string }) => item.key === 'jobReadyPush');
      await http().patch('/v1/admin/flags/jobReadyPush').auth(operator.accessToken, { type: 'bearer' }).send({ enabled: false, expectedRevision: current.revision, reason: 'FCM incident' }).expect(200);
      const user = await subscriber(), jobId = await completion(user.user.id);
      expect(await dispatcher().drain()).toMatchObject({ skipped: 1 });
      expect(await pushState(jobId)).toMatchObject({ state: 'skipped', code: 'FEATURE_DISABLED' });
      await http().patch('/v1/admin/flags/jobReadyPush').auth(operator.accessToken, { type: 'bearer' }).send({ enabled: true, expectedRevision: current.revision + 1, reason: 'FCM recovered' }).expect(200);
    });
  });
});
