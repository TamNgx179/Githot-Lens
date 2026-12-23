import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import { CalendarService, toCalendarView, validDate, wallTime } from '../src/features/calendar/calendar.service.js';
import { GoogleCalendarTransport, readGoogleJson } from '../src/features/calendar/google-calendar.transport.js';
import { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../src/features/calendar/calendar.worker.js';
import { CalendarWebhook } from '../src/features/calendar/calendar.webhook.js';
import { calendarModels } from '../src/features/calendar/calendar.persistence.js';
import type { Schema } from 'mongoose';
import { DocumentJobHandlerRegistry } from '../src/features/document-jobs/index.js';
import { CalendarFailure, classifyGoogle, reconcileDelay, recoveryDelay } from '../src/features/calendar/calendar.policy.js';
import type { CalendarWriteDto } from '../src/features/calendar/calendar.dto.js';

const event = (id = 'event1') => ({ id, summary: 'Synthetic meeting', etag: '"version1"', status: 'confirmed',
  start: { dateTime: '2026-10-13T09:00:00Z', timeZone: 'UTC' }, end: { dateTime: '2026-10-13T10:00:00Z', timeZone: 'UTC' } });
describe('Calendar HTTP + real Mongo replica set + isolated real Redis', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, service: CalendarService, quota: CalendarQuota, webhook: CalendarWebhook;
  let worker: CalendarWorkerRuntime | undefined, authRuntime: ReturnType<typeof configureApp>;
  let afterChannelRead: ((document: any) => Promise<void>) | undefined;
  let failure: CalendarFailure | undefined, handler: ((path: string, method: string, body?: any) => Promise<any>) | undefined;
  const calls: { path: string; method: string; body?: any; etag?: string; cost: number }[] = [], provider = new Map<string, any>();
  const config = Object.assign(new CalendarConfig(), { enabled: true, clientId: 'synthetic-client', clientSecret: 'synthetic-secret',
    key: randomBytes(32).toString('hex'), redisUrl: process.env.CALENDAR_TEST_REDIS_URL || '', webhookUrl: '', projectPerMinute: 10000, connectionPerMinute: 1000 });
  // External provider boundary only. Domain services/guards/models/queue/limiter are real.
  const transport = {
    exchange: async (_owner: string, code: string) => {
      if (code === 'denied') throw new CalendarFailure('PERMISSION_REQUIRED', 403);
      return { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresAt: Date.now() + 3600000 };
    },
    token: async () => { if (failure) throw failure; return { access_token: 'synthetic-refreshed', expires_in: 3600 }; },
    call: async (userId: string, _access: string, path: string, method = 'GET', body?: any, etag?: string, cost = 1): Promise<any> => {
      await quota.reserve(userId, cost); calls.push({ path, method, body, etag, cost });
      if (handler) return handler(path, method, body);
      if (failure) throw failure;
      if (path === 'colors') return { event: { '1': { background: '#039be5' }, '2': { background: '#d50000' } } };
      if (path === 'users/me/calendarList/primary' || path === 'users/me/calendarList/owned') return { id: 'owned', summary: 'Synthetic owned calendar', accessRole: 'owner', timeZone: 'UTC' };
      if (path === 'users/me/calendarList/foreign') return { id: 'foreign', accessRole: 'reader', timeZone: 'UTC' };
      if (path.startsWith('users/me/calendarList?')) return { items: [{ id: 'owned', summary: 'Owned', accessRole: 'owner', timeZone: 'UTC' }, { id: 'foreign', accessRole: 'reader' }] };
      if (path.includes('/events?')) return { items: [event()], nextSyncToken: 'cursor-new' };
      if (method === 'POST' && path.endsWith('/events')) { const result = { ...body, etag: '"created"' }; provider.set(body.id, result); return result; }
      const id = decodeURIComponent(path.split('?')[0].split('/').at(-1)!);
      if (method === 'GET') { const result = provider.get(id); if (!result) throw new CalendarFailure('EVENT_GONE', 404); return result; }
      if (method === 'PATCH') { const result = { ...provider.get(id), ...body, etag: '"updated"' }; provider.set(id, result); return result; }
      if (method === 'DELETE') { if (provider.get(id)?.etag !== etag) throw new CalendarFailure('EVENT_CONFLICT', 412); provider.delete(id); return {}; }
      return {};
    },
  };
  beforeAll(async () => {
    if (!process.env.CALENDAR_TEST_REDIS_URL || process.env.CALENDAR_TEST_ISOLATED !== 'true') throw new Error('Run npm run api:test with its isolated Redis runner.');
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const auth = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_calendar_test'), jwtSecret: randomBytes(48).toString('base64url') });
    // A test-only schema observation barrier, not a mocked service/query: after an actual
    // Mongo read, a controlled concurrent Mongo writer can invalidate that exact snapshot.
    (calendarModels.find(model => model.name === 'CalendarChannel')!.schema as Schema).post('findOne', async (document: any) => {
      if (afterChannelRead) await afterChannelRead(document);
    });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(auth)
      .overrideProvider(CalendarConfig).useValue(config).overrideProvider(GoogleCalendarTransport).useValue(transport).compile();
    app = module.createNestApplication({ logger: false }); authRuntime = configureApp(app, auth); await app.init();
    service = app.get(CalendarService); quota = app.get(CalendarQuota); webhook = app.get(CalendarWebhook);
    await (await quota.connect()).ping(); // Intentionally fails if isolated Redis is absent, no memory fallback.
  });
  afterAll(async () => { await worker?.stop(); await app?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    afterChannelRead = undefined;
    Object.assign(config, { webhookUrl: '', enabled: true, projectPerMinute: 10000, connectionPerMinute: 1000 });
    await worker?.stop(); worker = undefined;
    await Promise.all([service.jobs.deleteMany({}), service.connections.deleteMany({}), service.cache.deleteMany({}), service.attempts.deleteMany({}), webhook.channels.deleteMany({}),
      service.db.collection('account_cleanup').deleteMany({}), service.db.collection('account_cleanup_payloads').deleteMany({}), service.db.collection('calendar_grant_cleanup').deleteMany({})]);
    await (await quota.connect()).flushdb(); // Only the named disposable Redis container/database above.
    await authRuntime.authRateLimitStore.resetAll(); failure = undefined; handler = undefined; calls.length = 0; provider.clear();
  });
  async function account() { return (await request(app.getHttpServer()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `test-${randomUUID()}@example.com`, password: 'Synthetic-calendar-password-2026!' }).expect(201)).body; }
  const http = () => request(app.getHttpServer());
  const post = (path: string, token: string, body: object = {}) => request(app.getHttpServer()).post('/v1/calendar/' + path).auth(token, { type: 'bearer' }).send(body);
  async function connect(a: any) {
    const start = (await post('connections/start', a.accessToken).expect(201)).body;
    await post('connections/exchange', a.accessToken, { attemptId: start.attemptId, serverAuthCode: 'synthetic-code', consent: true }).expect(201);
    await post('calendars/select', a.accessToken, { calendarId: 'owned' }).expect(201); return start;
  }
  const input = (): CalendarWriteDto => ({ clientRequestId: randomUUID(), confirmed: true, calendarId: 'owned', generation: 2, title: 'Synthetic meeting', date: '2026-10-13', start: '09:00', end: '10:00', timezone: 'UTC' });
  it('accepts app timezone independent of destination, stores exact instant and renders A/B without mutation', async () => {
    const a = await account(); await connect(a);
    const dto = { ...input(), date: '2026-10-26', start: '07:00', end: '08:00', timezone: 'Asia/Ho_Chi_Minh' };
    await post('events', a.accessToken, dto).expect(201);
    const id = createHash('sha256').update(a.user.id + ':' + dto.clientRequestId).digest('hex');
    const job = await service.jobs.findById(id).select('+payload');
    expect(job?.payload?.start.dateTime).toBe('2026-10-26T00:00:00.000Z');
    expect(job?.payload?.start.timeZone).toBe('Asia/Ho_Chi_Minh');
    const original = { ...event('zone-event'), start: job!.payload!.start, end: job!.payload!.end };
    await service.jobs.updateOne({ _id: id }, { $set: { state: 'done', result: original } });
    const url = '/v1/calendar/operations/' + dto.clientRequestId;
    const fromA = (await request(app.getHttpServer()).get(url + '?timezone=Asia%2FHo_Chi_Minh').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    const fromB = (await request(app.getHttpServer()).get(url + '?timezone=America%2FNew_York').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(fromA.event.start).toBe('07:00'); expect(fromB.event.start).toBe('20:00'); expect(fromB.event.date).toBe('2026-10-25');
    expect(fromA.event.startInstant).toBe(fromB.event.startInstant);
    expect((await service.jobs.findById(id).select('+payload'))!.payload).toEqual(job!.payload);
    const b = await account();
    await request(app.getHttpServer()).get(url + '?timezone=UTC').auth(b.accessToken, { type: 'bearer' }).expect(404);
    await request(app.getHttpServer()).get(url + '?timezone=UTC').expect(401);
    await post('events', a.accessToken, dto).expect(201); expect(await service.jobs.countDocuments({ _id: id })).toBe(1);
  });
  it('acknowledges the requested timezone alias when returning a synced recurring event', async () => {
    const a = await account(); await connect(a);
    const timed = { ...event('alias-instance'), recurringEventId: 'alias-series',
      originalStartTime: { dateTime: '2026-11-08T06:00:00Z' },
      start: { dateTime: '2026-11-08T06:00:00Z', timeZone: 'Asia/Ho_Chi_Minh' },
      end: { dateTime: '2026-11-08T07:00:00Z', timeZone: 'Asia/Ho_Chi_Minh' } };
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'alias-view' } });
    await service.cache.create({ userId: a.user.id, generation: 2, calendarId: 'owned', kind: 'view',
      snapshot: 'alias-view', eventId: timed.id, data: timed, expiresAt: new Date(Date.now() + 60000) });
    const result = await request(app.getHttpServer()).get('/v1/calendar/events?timezone=Africa%2FAsmara')
      .auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(result.body.viewTimezone).toBe('Africa/Asmara');
    expect(result.body.items).toHaveLength(1);
    expect(result.body.items[0]).toMatchObject({ start: '09:00', end: '10:00', date: '2026-11-08',
      recurringEventId: 'alias-series', originalStartTime: '2026-11-08T06:00:00Z', eventTimezone: 'Asia/Ho_Chi_Minh' });
  });
  it('acknowledges a valid requested alias before sync and with an empty view', async () => {
    const a = await account(); await connect(a);
    for (const synced of [false, true]) {
      if (synced) await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'empty-alias-view' } });
      const result = await request(app.getHttpServer()).get('/v1/calendar/events?timezone=Africa%2FAsmara')
        .auth(a.accessToken, { type: 'bearer' }).expect(200);
      expect(result.body).toMatchObject({ viewTimezone: 'Africa/Asmara', timezone: 'UTC', items: [] });
    }
  });
  it.each(['Bad/Zone', '+03:00', 'UTC+03:00'])('rejects invalid event view timezone %s before provider calls', async timezone => {
    const a = await account(); await connect(a); const baseline = calls.length;
    const result = await request(app.getHttpServer()).get('/v1/calendar/events').query({ timezone })
      .auth(a.accessToken, { type: 'bearer' }).expect(400);
    expect(result.body.code).toBe('CALENDAR_TIMEZONE_INVALID');
    expect(calls).toHaveLength(baseline);
  });
  it('retains legacy calendar-default projection and empty acknowledgement behavior without a requested timezone', async () => {
    const a = await account(); await connect(a);
    const empty = await request(app.getHttpServer()).get('/v1/calendar/events').auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(empty.body.items).toEqual([]); expect(empty.body.viewTimezone).toBeUndefined();
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'legacy-view' } });
    const timed = event('legacy-event');
    await service.cache.create({ userId: a.user.id, generation: 2, calendarId: 'owned', kind: 'view',
      snapshot: 'legacy-view', eventId: timed.id, data: timed, expiresAt: new Date(Date.now() + 60000) });
    const result = await request(app.getHttpServer()).get('/v1/calendar/events').auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(result.body.viewTimezone).toBe('UTC'); expect(result.body.items[0].start).toBe('09:00');
  });
  it('projects shared cache and detail in caller zone but preserves all-day dates and recurrence zone', async () => {
    const a = await account(); await connect(a);
    const timed = { ...event('zone-series'), start: { dateTime: '2026-10-26T00:00:00Z', timeZone: 'Asia/Ho_Chi_Minh' }, end: { dateTime: '2026-10-26T01:00:00Z', timeZone: 'Asia/Ho_Chi_Minh' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'] };
    const allDay = { ...event('all-day'), start: { date: '2026-10-26' }, end: { date: '2026-10-27' } };
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'zone-view' } });
    await service.cache.create([timed, allDay].map(data => ({ userId: a.user.id, generation: 2, calendarId: 'owned', kind: 'view', snapshot: 'zone-view', eventId: data.id, data, expiresAt: new Date(Date.now() + 60000) })));
    const result = await request(app.getHttpServer()).get('/v1/calendar/events?timezone=America%2FNew_York').auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(result.body.items.find((x: any) => x.id === 'zone-series')).toMatchObject({ start: '20:00', date: '2026-10-25', eventTimezone: 'Asia/Ho_Chi_Minh', editable: true, recurrence: { weekdays: [1] } });
    expect(result.body.items.find((x: any) => x.id === 'all-day')).toMatchObject({ date: '2026-10-26', endDate: '2026-10-27', allDay: true });
    provider.set(timed.id, timed);
    const detail = await request(app.getHttpServer()).get('/v1/calendar/events/zone-series?timezone=America%2FNew_York').auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(detail.body.start).toBe('20:00'); expect(detail.body.recurrence.weekdays).toEqual([1]);
  });
  it('rejects invalid view zone before provider calls and persists sync context without changing calendar zone', async () => {
    const a = await account(); await connect(a); const baseline = calls.length;
    await request(app.getHttpServer()).get('/v1/calendar/events/any?timezone=Bad%2FZone').auth(a.accessToken, { type: 'bearer' }).expect(400);
    expect(calls).toHaveLength(baseline);
    await post('sync', a.accessToken, { startDate: '2026-10-26', endDate: '2026-11-02', timezone: 'America/New_York' }).expect(201);
    const c = await service.connections.findOne({ userId: a.user.id });
    expect(c!.viewWindow!.timezone).toBe('America/New_York'); expect(c!.timezone).toBe('UTC');
    await post('events', a.accessToken, { ...input(), date: '2026-11-01', start: '01:30', end: '02:30', timezone: 'America/New_York' }).expect(400);
  });
  it('does not publish an automatic scheduling cooldown as manual quota exhaustion', async () => {
    const a = await account(); await connect(a);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { cooldownUntil: new Date(Date.now() + 60000) } });
    const result = await service.status(a.user.id);
    expect(result.retryAt).toBeNull();
  });
  it('publishes the latest refresh deadline with server time and never guesses an unknown quota reset', async () => {
    const a = await account(); await connect(a);
    const pauseUntil = new Date(Date.now() + 180000), cooldownUntil = new Date(Date.now() + 60000);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { status: 'quota_paused', error: 'RATE_LIMITED', pauseUntil, cooldownUntil } });
    expect((await service.status(a.user.id)).retryAt).toEqual(pauseUntil);
    const later = new Date(Date.now() + 300000);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { cooldownUntil: later } });
    const known = await service.status(a.user.id);
    expect(known.retryAt).toEqual(pauseUntil); expect(Number.isFinite(Date.parse(known.serverNow))).toBe(true);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { error: 'QUOTA_PAUSED' } });
    const count = calls.length;
    expect((await service.status(a.user.id)).retryAt).toBeNull(); expect(calls).toHaveLength(count);
  });
  it.each<[string, Record<string, number>, string]>([
    ['2026-10-31', { monthDay: -1 }, 'BYMONTHDAY=-1'],
    ['2026-10-13', { ordinal: 2, weekday: 2 }, 'BYDAY=2TU'],
    ['2026-10-13', { monthDay: 13 }, 'BYMONTHDAY=13'],
  ])('writes and reads one source-native monthly series at %s', async (date, selector, encoded) => {
    const a = await account(); await connect(a);
    const dto = { ...input(), date, endDate: date, recurrence: { frequency: 'monthly', interval: 1, ...selector, count: 3 } };
    const result = (await post('events', a.accessToken, dto).expect(201)).body;
    const id = createHash('sha256').update(a.user.id + ':' + result.clientRequestId).digest('hex');
    const job = await service.jobs.findById(id).select('+payload');
    expect(job?.payload?.recurrence[0]).toContain(encoded);
    await post('events', a.accessToken, { ...dto, recurrence: { frequency: 'monthly', interval: 2, ...selector, count: 3 } }).expect(409);
    await startWorker(); await state(id, 'done');
    expect(calls.filter(call => call.method === 'POST' && call.path.endsWith('/events'))).toHaveLength(1);
    expect((await service.operation(a.user.id, result.clientRequestId)).event?.recurrence).toEqual(dto.recurrence);
  });
  it('rejects off-pattern and conflicting monthly selectors without accepting source writes', async () => {
    const a = await account(); await connect(a);
    for (const selector of [{ monthDay: -1 }, { ordinal: 3, weekday: 2 }, { ordinal: 2, weekday: 8 }, { monthDay: 13, ordinal: 2, weekday: 2 }, { monthDay: 0 }]) {
      await post('events', a.accessToken, { ...input(), recurrence: { frequency: 'monthly', interval: 1, ...selector } }).expect(400);
    }
    expect(await service.jobs.countDocuments({ kind: 'create' })).toBe(0); expect(calls.some(call => call.method !== 'GET')).toBe(false);
  });
  it('guards palette and event-inspection routes, using the active source only', async () => {
    await request(app.getHttpServer()).get('/v1/calendar/colors').expect(401);
    await request(app.getHttpServer()).get('/v1/calendar/events/master').expect(401);
    const a = await account(), b = await account(); await connect(a);
    const palette = (await request(app.getHttpServer()).get('/v1/calendar/colors').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(palette).toMatchObject({ calendarId: 'owned', generation: 2, items: [{ key: '1', color: '#039be5' }, { key: '2', color: '#d50000' }] });
    await request(app.getHttpServer()).get('/v1/calendar/colors').auth(b.accessToken, { type: 'bearer' }).expect(409);
    await request(app.getHttpServer()).get('/v1/calendar/events/not-a-known-event').auth(a.accessToken, { type: 'bearer' }).expect(404);
    // Transport errors are not resource enumeration; no tokens/event bodies in response.
    expect(calls.some(call => call.path.includes('not-a-known-event'))).toBe(true);
  });
  it('stores one all-day recurring master with exclusive dates and provider color, rejecting changed replay', async () => {
    const a = await account(); await connect(a);
    const dto = { ...input(), allDay: true, endDate: '2026-10-14', recurrence: { frequency: 'daily', interval: 2, count: 3 }, colorKey: '1' };
    const result = (await post('events', a.accessToken, dto).expect(201)).body;
    const job = await service.jobs.findById(createHash('sha256').update(a.user.id + ':' + dto.clientRequestId).digest('hex')).select('+payload');
    expect(job?.payload).toMatchObject({ start: { date: dto.date }, end: { date: '2026-10-15' }, recurrence: ['RRULE:FREQ=DAILY;INTERVAL=2;WKST=MO;COUNT=3'], colorId: '1' });
    expect(job?.payload?.start.dateTime).toBeUndefined();
    await post('events', a.accessToken, { ...dto, colorKey: '2' }).expect(409);
    await startWorker(); await state(job!._id, 'done');
    expect(calls.filter(call => call.method === 'POST' && call.path.endsWith('/events'))).toHaveLength(1);
    expect((await service.operation(a.user.id, result.clientRequestId)).event).toMatchObject({ allDay: true, series: true, colorKey: '1' });
  });
  it('rejects invalid recurrence, color and source generation before accepting a write', async () => {
    const a = await account(); await connect(a);
    await post('events', a.accessToken, { ...input(), recurrence: { frequency: 'daily', interval: 0 } }).expect(400);
    await post('events', a.accessToken, { ...input(), recurrence: { frequency: 'weekly', interval: 1, weekdays: [3] } }).expect(400);
    await post('events', a.accessToken, { ...input(), colorKey: 'not-in-source' }).expect(400);
    await post('events', a.accessToken, { ...input(), generation: 1 }).expect(409);
    await post('events', a.accessToken, { ...input(), recurrence: { frequency: 'daily', interval: 1, raw: 'RRULE:FREQ=SECONDLY' } }).expect(400);
    expect(await service.jobs.countDocuments({ kind: 'create' })).toBe(0);
  });
  it('requires explicit scope and original anchor before modifying a recurring occurrence', async () => {
    const a = await account(); await connect(a);
    provider.set('instance', { id: 'instance', etag: '"instance"', recurringEventId: 'master', originalStartTime: { date: '2026-10-13' }, start: { date: '2026-10-13' }, end: { date: '2026-10-14' }, summary: 'Original' });
    const dto = { ...input(), allDay: true, eventId: 'instance', etag: '"instance"', scope: 'instance', originalStartTime: '2026-10-12' };
    const result = (await post('events', a.accessToken, dto).expect(201)).body; await startWorker();
    const id = createHash('sha256').update(a.user.id + ':' + result.clientRequestId).digest('hex'); await state(id, 'failed');
    expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  });
  it('keeps the real application document registry empty until an explicit production handler exists', async () => {
    expect(app.get(DocumentJobHandlerRegistry).kinds()).toEqual([]);
    await request(app.getHttpServer()).post('/v1/document-jobs').send({}).expect(401);
    const a = await account();
    expect((await request(app.getHttpServer()).get('/v1/document-jobs/capabilities').auth(a.accessToken, { type: 'bearer' }).expect(200)).body.available).toBe(false);
  });
  async function startWorker() {
    // Prevent unrelated background sync while focused write tests run.
    await service.connections.updateMany({}, { $set: { nextSyncAt: new Date(Date.now() + 3600000) } });
    worker = new CalendarWorkerRuntime(service, quota, webhook); expect(await worker.start()).toBe(true);
  }
  async function state(id: string, target: string, timeout = 10000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const job = await service.jobs.findById(id).select('+pageToken +baseSyncToken'); if (job?.state === target) return job;
      await new Promise(resolve => setTimeout(resolve, 20)); }
    const failed = await service.jobs.findById(id);
    throw new Error(`Expected job state ${target}; actual=${failed?.state}, kind=${failed?.kind}, code=${failed?.error}`);
  }
  async function scheduledDone(id: string) {
    const end = Date.now() + 10000;
    // tick snapshots its due cutoff before inserting jobs. The following tick dispatches
    // newly inserted work; calling it here avoids waiting a real 60s scheduler interval.
    while (Date.now() < end) {
      await worker!.tick();
      const job = await service.jobs.findById(id);
      if (job?.state === 'done') return job;
      if (['failed', 'cancelled', 'paused'].includes(job?.state || '')) throw new Error(`Scheduler ${job?.kind}: ${job?.state}/${job?.error}`);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return state(id, 'done', 1);
  }
  async function jobFor(a: any, kind: 'sync' | 'view', payload?: object) {
    const c = await service.current(a.user.id); return service.jobs.create(service.makeJob(c, kind, payload));
  }
  it('dispatches a newly confirmed write without waiting for the reconciliation tick', async () => {
    const a = await account(); await connect(a); await startWorker();
    await post('events', a.accessToken, { ...input(), title: 'Họp nhóm tiếng Việt' }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' });
    await state(job!._id, 'done', 3000);
    expect((await service.events(a.user.id)).items.some((item: any) => item.title === 'Họp nhóm tiếng Việt')).toBe(true);
  });
  it('dispatches manual refresh immediately without a scheduler tick and reports its view state', async () => {
    const a = await account(); await connect(a); await startWorker();
    const response = await post('sync', a.accessToken, { startDate: '2026-10-12', endDate: '2026-10-19' }).expect(201);
    expect(response.body.accepted).toBe(true); expect(response.body.syncJob.window.startDate).toBe('2026-10-12');
    await state(response.body.syncJob.id, 'done', 3000);
    expect((await service.events(a.user.id)).items).toHaveLength(1);
  });
  it('preserves a change hint during an in-flight view and queues a cooldown-bounded follow-up', async () => {
    const a = await account(); await connect(a); await startWorker();
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    handler = async () => { entered(); await held; return { items: [event()], nextSyncToken: 'cursor-view' }; };
    const range = { startDate: '2026-10-12', endDate: '2026-10-19' };
    const first = await post('sync', a.accessToken, range).expect(201); await started;
    try {
      await service.requestSync(a.user.id, range, true, 2);
      expect(await service.jobs.countDocuments({ kind: 'view' })).toBe(1);
    } finally { release(); }
    await state(first.body.syncJob.id, 'done', 3000);
    const next = await service.jobs.findOne({ kind: 'view', _id: { $ne: first.body.syncJob.id } });
    expect(next).toBeTruthy(); expect(next!.dueAt.getTime()).toBeGreaterThan(Date.now() + 50000);
    expect((await service.status(a.user.id)).syncJob?.id).toBe(next!._id);
  });
  it('confirms conditional delete once, removes cached events and deduplicates replay', async () => {
    const a = await account(); await connect(a); provider.set('event1', event()); await startWorker();
    const dto = { clientRequestId: randomUUID(), confirmed: true, calendarId: 'owned', generation: 2, eventId: 'event1', etag: '"version1"' };
    await post('events/delete', a.accessToken, dto).expect(201);
    const job = await service.jobs.findOne({ kind: 'delete', userId: a.user.id }); await state(job!._id, 'done', 3000);
    expect(provider.has('event1')).toBe(false);
    const deletes = calls.filter(call => call.method === 'DELETE'); expect(deletes).toHaveLength(1); expect(deletes[0].etag).toBe(dto.etag);
    const replay = await post('events/delete', a.accessToken, dto).expect(201); expect(replay.body.deletedId).toBe('event1');
    expect(await service.jobs.countDocuments({ kind: 'delete' })).toBe(1);
    await post('events/delete', a.accessToken, { ...dto, eventId: 'another' }).expect(409);
    expect((await service.events(a.user.id)).items).toEqual([]);
  });
  it('refuses unauthenticated, malformed, foreign and stale deletion without provider access', async () => {
    const a = await account(), b = await account(); await connect(a); await connect(b);
    const dto = { clientRequestId: randomUUID(), confirmed: true, calendarId: 'owned', generation: 2, eventId: 'event1', etag: 'v1' };
    await request(app.getHttpServer()).post('/v1/calendar/events/delete').send(dto).expect(401);
    await post('events/delete', a.accessToken, { ...dto, confirmed: false }).expect(400);
    await post('events/delete', a.accessToken, { ...dto, calendarId: 'foreign' }).expect(409);
    await post('events/delete', a.accessToken, { ...dto, generation: 1 }).expect(409);
    await post('events/delete', a.accessToken, dto).expect(201);
    await request(app.getHttpServer()).get('/v1/calendar/operations/' + dto.clientRequestId).auth(b.accessToken, { type: 'bearer' }).expect(404);
    expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  });
  it.each(['changed', 'recurring'])('rejects %s event deletion without changing provider data', async variant => {
    const a = await account(); await connect(a); provider.set('event1', { ...event(), ...(variant === 'changed' ? { etag: 'new-version' } : { recurrence: ['RRULE:FREQ=DAILY'] }) }); await startWorker();
    await post('events/delete', a.accessToken, { clientRequestId: randomUUID(), confirmed: true, calendarId: 'owned', generation: 2, eventId: 'event1', etag: '"version1"' }).expect(201);
    const job = await service.jobs.findOne({ kind: 'delete' }); const failed = await state(job!._id, 'failed', 3000);
    expect(failed.error).toBe('EVENT_CONFLICT'); expect(provider.has('event1')).toBe(true); expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  });
  it('recovers an uncertain delete by checking absence and source permission without deleting twice', async () => {
    const a = await account(); await connect(a); provider.set('event1', event()); await startWorker();
    let deletes = 0;
    handler = async (path, method) => {
      if (path.startsWith('users/me/calendarList/')) return { accessRole: 'owner' };
      if (method === 'GET') { const item = provider.get('event1'); if (!item) throw new CalendarFailure('EVENT_GONE', 404); return item; }
      if (method === 'DELETE') { deletes++; provider.delete('event1'); throw new CalendarFailure('PROVIDER_TEMPORARY', 503, 0, true); }
      return {};
    };
    const dto = { clientRequestId: randomUUID(), confirmed: true, calendarId: 'owned', generation: 2, eventId: 'event1', etag: '"version1"' };
    await post('events/delete', a.accessToken, dto).expect(201);
    const job = await service.jobs.findOne({ kind: 'delete' }); await state(job!._id, 'waiting');
    await service.jobs.updateOne({ _id: job!._id }, { $set: { state: 'unknown', retries: 3 } });
    await post(`operations/${dto.clientRequestId}/retry`, a.accessToken).expect(201);
    await state(job!._id, 'done', 3000); expect(deletes).toBe(1);
  });
  it('dispatches a webhook view without a scheduler tick and reflects external deletion', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); await startWorker();
    const refreshed = await post('sync', a.accessToken, { startDate: '2026-10-12', endDate: '2026-10-19' }); await state(refreshed.body.syncJob.id, 'done', 3000);
    // Job completion is committed before the worker's finally releases its connection lease.
    // Install this synthetic watch only after that real lifecycle has finished.
    const idleUntil = Date.now() + 3000;
    while ((await service.current(a.user.id)).lease && Date.now() < idleUntil) await new Promise(resolve => setTimeout(resolve, 10));
    const c = await service.current(a.user.id); let headers: Record<string, string> = {};
    expect(c.lease).toBeUndefined();
    await webhook.watch(c, async (_path, _method, body: any) => { headers = { 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token, 'x-goog-resource-id': 'resource-now', 'x-goog-resource-state': 'exists' }; return { resourceId: 'resource-now', expiration: String(Date.now() + 86400000) }; });
    await service.connections.updateOne({ userId: a.user.id }, { $set: { cooldownUntil: new Date(0) } });
    handler = async () => ({ items: [], nextSyncToken: 'after-external-delete' });
    await webhook.receive(headers); const next = (await service.status(a.user.id)).syncJob!;
    expect(next.id).not.toBe(refreshed.body.syncJob.id); await state(next.id, 'done', 3000);
    expect((await service.events(a.user.id)).items).toEqual([]);
    expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  });
  it('releases a contended connection and retries promptly without a reconciliation tick', async () => {
    const a = await account(); await connect(a); await startWorker();
    await service.connections.updateOne({ userId: a.user.id }, { $set: { lease: 'synthetic-reader', leaseUntil: new Date(Date.now() + 10000) } });
    await post('events', a.accessToken, input()).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' });
    const waiting = await state(job!._id, 'waiting');
    expect(waiting.dueAt.getTime() - Date.now()).toBeLessThan(2000);
    await service.connections.updateOne({ userId: a.user.id, lease: 'synthetic-reader' }, { $unset: { lease: 1, leaseUntil: 1 } });
    await state(job!._id, 'done', 4000); expect(provider.size).toBe(1);
  });
  it('requires authentication and refuses unconfigured grant without breaking Auth', async () => {
    await request(app.getHttpServer()).get('/v1/calendar/events').expect(401);
    const a = await account(); Object.assign(config, { enabled: false });
    await post('connections/start', a.accessToken).expect(503);
    expect((await request(app.getHttpServer()).get('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).expect(200)).body.id).toBe(a.user.id);
  });
  it('uses owner/session single-use consent and keeps Lens identity unchanged', async () => {
    const a = await account(), b = await account();
    const start = (await post('connections/start', a.accessToken).expect(201)).body;
    const grant = { attemptId: start.attemptId, serverAuthCode: 'synthetic-code', consent: true };
    await post('connections/exchange', b.accessToken, grant).expect(400);
    await post('connections/exchange', a.accessToken, { ...grant, consent: false }).expect(400);
    const result = await post('connections/exchange', a.accessToken, grant).expect(201);
    expect(JSON.stringify(result.body)).not.toMatch(/synthetic-access|synthetic-refresh|credentials/);
    await post('connections/exchange', a.accessToken, grant).expect(400);
    const me = (await request(app.getHttpServer()).get('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(me.email).toBe(a.user.email); expect(me.canChangePassword).toBe(true);
    const c = await service.current(a.user.id, false); expect(c.credentials).not.toContain('synthetic-refresh');
    expect(config.decrypt(c.credentials!).refreshToken).toBe('synthetic-refresh');
  });
  it('denied grant stores no connection, expiry/replay remains refused', async () => {
    const a = await account(), start = (await post('connections/start', a.accessToken).expect(201)).body;
    await post('connections/exchange', a.accessToken, { attemptId: start.attemptId, serverAuthCode: 'denied', consent: true }).expect(400);
    expect(await service.connections.countDocuments({ userId: a.user.id })).toBe(0);
  });
  it('lists owned calendars only and refuses forged selection and malformed DTO', async () => {
    const a = await account(); await connect(a);
    const result = await post('calendars/list', a.accessToken).expect(201); expect(result.body.items.map((x: any) => x.id)).toEqual(['owned']);
    await post('calendars/select', a.accessToken, { calendarId: 'foreign' }).expect(400);
    await post('events', a.accessToken, { ...input(), userId: 'other' }).expect(400);
    await post('events', a.accessToken, { ...input(), confirmed: false }).expect(400);
    await post('events', a.accessToken, { ...input(), date: '2025-12-31' }).expect(400);
    await post('events', a.accessToken, { ...input(), generation: 1 }).expect(409);
    await post('events', a.accessToken, { ...input(), calendarId: 'foreign' }).expect(409);
  });
  it('atomically coalesces two devices refresh with shared cooldown', async () => {
    const a = await account(); await connect(a);
    const dto = { startDate: '2026-10-12', endDate: '2026-10-19' };
    const results = await Promise.all([post('sync', a.accessToken, dto), post('sync', a.accessToken, dto)]);
    expect(results.map(x => x.body.accepted).filter(Boolean)).toHaveLength(1);
    expect(await service.jobs.countDocuments({ userId: a.user.id, kind: 'view' })).toBe(1);
    await post('sync', a.accessToken, { startDate: '2026-10-12', endDate: '2026-12-19' }).expect(400);
  });
  it('journals idempotent writes and rejects UUID payload replay and other owner lookup', async () => {
    const a = await account(), b = await account(); await connect(a); const dto = input();
    await post('events', a.accessToken, dto).expect(201); await post('events', a.accessToken, dto).expect(201);
    expect(await service.jobs.countDocuments({ userId: a.user.id, kind: 'create' })).toBe(1);
    await post('events', a.accessToken, { ...dto, title: 'Changed' }).expect(409);
    await request(app.getHttpServer()).get('/v1/calendar/operations/' + dto.clientRequestId).auth(b.accessToken, { type: 'bearer' }).expect(404);
  });
  it('runs a real queue consumer and confirms provider result without duplicate create', async () => {
    const a = await account(); await connect(a); const dto = input(); await post('events', a.accessToken, dto).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }); await startWorker(); await state(job!._id, 'done');
    expect(calls.filter(x => x.method === 'POST' && x.path.endsWith('/events'))).toHaveLength(1);
    const result = (await request(app.getHttpServer()).get('/v1/calendar/operations/' + dto.clientRequestId).auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(result.state).toBe('done'); expect(result.event.title).toBe('Synthetic meeting');
    await post('events', a.accessToken, dto).expect(201); await worker!.tick(); expect(provider.size).toBe(1);
  });
  it('recovers unknown accepted insert by stable ID lookup, not blind resend', async () => {
    const a = await account(); await connect(a); await post('events', a.accessToken, input()).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }).select('+payload');
    provider.set(job!.eventId!, { ...job!.payload, id: job!.eventId, etag: '"existing"' });
    await service.jobs.updateOne({ _id: job!._id }, { $set: { unknown: true } }); await startWorker(); await state(job!._id, 'done');
    expect(calls.filter(x => x.method === 'POST' && x.path.endsWith('/events'))).toHaveLength(0);
  });
  it.each(['create', 'edit'] as const)('recovers %s accepted by Google after the in-flight lease expires', async kind => {
    const a = await account(); await connect(a);
    if (kind === 'edit') provider.set('event1', event());
    await post('events', a.accessToken, { ...input(), ...(kind === 'edit'
      ? { eventId: 'event1', etag: '"version1"', title: 'Updated synthetic title' } : {}) }).expect(201);
    const job = (await service.jobs.findOne({ userId: a.user.id, kind }))!;
    await service.jobs.updateOne({ _id: job._id }, { $set: { dueAt: new Date(Date.now() + 60000) } });
    await startWorker();
    await service.jobs.updateOne({ _id: job._id }, { $set: { dueAt: new Date() } });
    const writeMethod = kind === 'edit' ? 'PATCH' : 'POST';
    handler = async (path, method, body) => {
      if (method === writeMethod) {
        const saved = { ...body, id: job.eventId, etag: '"accepted-before-lease-expiry"' };
        provider.set(job.eventId!, saved);
        await service.jobs.updateOne({ _id: job._id }, { $set: { leaseUntil: new Date(Date.now() - 1000) } });
        return saved;
      }
      if (path.endsWith('/' + job.eventId)) return provider.get(job.eventId!);
      return { items: [], nextSyncToken: 'after-write' };
    };
    await worker!.process(job._id);
    expect(await service.jobs.findById(job._id)).toMatchObject({ state: 'running', unknown: true });
    await worker!.tick();
    await state(job._id, 'done');
    expect(calls.filter(call => call.method === writeMethod && call.path.includes('/events'))).toHaveLength(1);
  });
  it('writes a selected reminder with the event and leaves existing reminders untouched on an ordinary edit', async () => {
    const a = await account(); await connect(a); await startWorker();
    await post('events', a.accessToken, { ...input(), reminderMinutes: 40321 }).expect(400);
    await post('events', a.accessToken, { ...input(), reminderMinutes: 15 }).expect(201);
    const created = (await service.jobs.findOne({ userId: a.user.id, kind: 'create' }))!;
    await state(created._id, 'done');
    expect(provider.get(created.eventId!).reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 15 }] });
    const edit = { ...input(), eventId: created.eventId, etag: provider.get(created.eventId!).etag, title: 'Updated event' };
    await post('events', a.accessToken, edit).expect(201);
    const updated = (await service.jobs.findOne({ userId: a.user.id, kind: 'edit' }))!;
    await state(updated._id, 'done');
    expect(calls.find(call => call.method === 'PATCH')?.body).not.toHaveProperty('reminders');
    expect(provider.get(created.eventId!).reminders.overrides[0].minutes).toBe(15);
  });
  it('unknown absent insert uses original stable ID and 409 enters lookup recovery', async () => {
    const a = await account(); await connect(a); await post('events', a.accessToken, input()).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' });
    await service.jobs.updateOne({ _id: job!._id }, { $set: { unknown: true } }); await startWorker(); await state(job!._id, 'done');
    expect(calls.find(x => x.method === 'POST' && x.path.endsWith('/events'))?.body.id).toBe(job!.eventId);
    expect(classifyGoogle(409, 'duplicate', null, true).code).toBe('EVENT_DUPLICATE');
  });
  it('reconciles unknown full-day colored series by dates, recurrence and color rather than recreating it', async () => {
    const a = await account(); await connect(a);
    await post('events', a.accessToken, { ...input(), allDay: true, endDate: '2026-10-13', colorKey: '1', recurrence: { frequency: 'daily', interval: 1, count: 3 } }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }).select('+payload');
    provider.set(job!.eventId!, { ...job!.payload, recurrence: ['RRULE:COUNT=3;FREQ=DAILY'], id: job!.eventId, etag: '"existing"' });
    await service.jobs.updateOne({ _id: job!._id }, { $set: { unknown: true } }); await startWorker(); await state(job!._id, 'done');
    expect(calls.filter(x => x.method === 'POST' && x.path.endsWith('/events'))).toHaveLength(0);
  });
  it('never accepts a wrong-color unknown series as the previously confirmed write', async () => {
    const a = await account(); await connect(a);
    await post('events', a.accessToken, { ...input(), allDay: true, colorKey: '1', recurrence: { frequency: 'daily', interval: 1, count: 3 } }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }).select('+payload');
    provider.set(job!.eventId!, { ...job!.payload, colorId: '2', id: job!.eventId, etag: '"different"' });
    await service.jobs.updateOne({ _id: job!._id }, { $set: { unknown: true } }); await startWorker(); await state(job!._id, 'failed');
    expect(calls.filter(x => x.method === 'POST' && x.path.endsWith('/events'))).toHaveLength(0);
  });
  it('uses If-Match allowlisted patch with weighted quota and preserves provider metadata', async () => {
    const a = await account(); await connect(a); provider.set('event1', { ...event(), location: 'Keep this location', description: 'Keep this note' });
    await post('events', a.accessToken, { ...input(), eventId: 'event1', etag: '"version1"', title: 'Changed title' }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'edit' }); await startWorker(); await state(job!._id, 'done');
    const patch = calls.find(x => x.method === 'PATCH'); expect(patch?.etag).toBe('"version1"'); expect(patch?.cost).toBe(3);
    expect(Object.keys(patch!.body).sort()).toEqual(['end', 'start', 'summary']); expect(provider.get('event1').location).toBe('Keep this location');
  });
  it('writes a stated location on create, changes or clears it on edit, and rejects invalid values', async () => {
    const a = await account(); await connect(a);
    expect(await service.status(a.user.id)).toMatchObject({ supportsLocation: true });
    for (const location of ['x'.repeat(201), null, 5]) await post('events', a.accessToken, { ...input(), location }).expect(400);
    const create = { ...input(), location: ' Phòng \n B2-305 ' }; await post('events', a.accessToken, create).expect(201); await post('events', a.accessToken, create).expect(201);
    await post('events', a.accessToken, { ...create, location: 'Phòng khác' }).expect(409);
    const created = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }); await startWorker(); await state(created!._id, 'done');
    expect(calls.find(x => x.method === 'POST' && x.path.endsWith('/events'))?.body.location).toBe('Phòng B2-305');
    provider.set('event1', { ...event(), location: 'Old room' });
    await post('events', a.accessToken, { ...input(), eventId: 'event1', etag: '"version1"', location: '' }).expect(201);
    const edit = await service.jobs.findOne({ userId: a.user.id, kind: 'edit' }); await worker!.tick(); await state(edit!._id, 'done');
    expect(calls.find(x => x.method === 'PATCH')?.body.location).toBe('');
    await post('events', a.accessToken, { ...input(), location: '' }).expect(201);
    // The running worker may take this job at any moment, so assert what the provider received.
    const blank = await service.jobs.findOne({ userId: a.user.id, kind: 'create', _id: { $ne: created!._id } }); await worker!.tick(); await state(blank!._id, 'done');
    const sent = calls.filter(x => x.method === 'POST' && x.path.endsWith('/events')); expect(sent).toHaveLength(2); expect(sent[1].body).not.toHaveProperty('location');
  });
  it('never accepts a different location as the previously confirmed write', async () => {
    const a = await account(); await connect(a); await post('events', a.accessToken, { ...input(), location: 'B2-305' }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }).select('+payload');
    provider.set(job!.eventId!, { ...job!.payload, location: 'Other', id: job!.eventId, etag: '"different"' });
    await service.jobs.updateOne({ _id: job!._id }, { $set: { unknown: true } }); await startWorker(); await state(job!._id, 'failed');
  });
  it('refuses etag conflict and recurring edit without overwriting provider', async () => {
    const a = await account(); await connect(a); provider.set('event1', { ...event(), etag: '"changed-elsewhere"' });
    await post('events', a.accessToken, { ...input(), eventId: 'event1', etag: '"version1"' }).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'edit' }); await startWorker(); const failed = await state(job!._id, 'failed');
    expect(failed.error).toBe('EVENT_CONFLICT'); expect(calls.some(x => x.method === 'PATCH')).toBe(false);
    expect(toCalendarView({ ...event(), recurringEventId: 'master' }, 'UTC')?.editable).toBe(false);
  });
  it('persists empty page checkpoint and resumes next page without premature cursor publication', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync');
    handler = async path => path.includes('pageToken=page2') ? { items: [event()], nextSyncToken: 'completed-cursor' } : { items: [], nextPageToken: 'page2' };
    // First next page fails, leaving the committed checkpoint for a later recovery.
    let second = false;
    handler = async path => {
      if (path.includes('pageToken=page2')) { if (!second) throw new CalendarFailure('PROVIDER_TEMPORARY'); return { items: [event()], nextSyncToken: 'completed-cursor' }; }
      return { items: [], nextPageToken: 'page2' };
    };
    await startWorker(); const waiting = await state(job._id, 'waiting'); expect(waiting.pageToken).toBe('page2');
    expect((await service.current(a.user.id)).syncToken).toBeUndefined();
    second = true; await service.jobs.updateOne({ _id: job._id }, { $set: { dueAt: new Date() } }); await worker!.tick(); await state(job._id, 'done');
    expect((await service.current(a.user.id)).syncToken).toBe('completed-cursor');
    expect(calls.filter(x => x.path.includes('/events?') && !x.path.includes('pageToken'))).toHaveLength(1);
  });
  it('incremental staging retains unchanged metadata and tombstones', async () => {
    const a = await account(); await connect(a);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { syncToken: 'old-cursor', syncRevision: 'old-snapshot', syncLastSyncedAt: new Date() } });
    const c = await service.current(a.user.id);
    await service.cache.create({ userId: a.user.id, generation: c.generation, calendarId: c.calendarId, kind: 'sync', snapshot: 'old-snapshot', eventId: 'unchanged', data: event('unchanged'), expiresAt: new Date(Date.now() + 86400000) });
    handler = async () => ({ items: [{ id: 'deleted', status: 'cancelled' }], nextSyncToken: 'new-cursor' });
    const job = await jobFor(a, 'sync'); await startWorker(); await state(job._id, 'done');
    const records = await service.cache.find({ userId: a.user.id, kind: 'sync' }); expect(records.map(x => x.eventId).sort()).toEqual(['deleted', 'unchanged']);
    expect(records.every(x => x.snapshot === job.snapshot)).toBe(true);
  });
  it('preserves latest range during cooldown and reschedules after older view completes', async () => {
    const a = await account(); await connect(a);
    const oldWindow = { startDate: '2026-10-12', endDate: '2026-10-19' }, newWindow = { startDate: '2026-10-19', endDate: '2026-10-26' };
    await post('sync', a.accessToken, { ...oldWindow, trigger: 'automatic' }).expect(201); await post('sync', a.accessToken, { ...newWindow, trigger: 'automatic' }).expect(201);
    const old = await service.jobs.findOne({ userId: a.user.id, kind: 'view' }); await startWorker(); await state(old!._id, 'done');
    const next = await service.jobs.findOne({ userId: a.user.id, kind: 'view', state: 'pending' }).select('+payload');
    expect(next?.payload).toEqual(newWindow); expect(next?.dueAt.getTime()).toBeGreaterThan(Date.now());
  });
  it('410 expired cursor rebuilds within same job, keeps journal and does not loop on full rebuild failure', async () => {
    const a = await account(); await connect(a);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { syncToken: 'expired', syncLastSyncedAt: new Date() } });
    handler = async path => { if (path.includes('syncToken=')) throw new CalendarFailure('CURSOR_EXPIRED', 410); return { items: [], nextSyncToken: 'rebuilt' }; };
    const job = await jobFor(a, 'sync'); await startWorker(); await state(job._id, 'done');
    expect((await service.current(a.user.id)).syncToken).toBe('rebuilt'); expect(calls.filter(x => x.path.includes('syncToken='))).toHaveLength(1);
  });
  it('only publishes view after last page and retains stale snapshot on later failure', async () => {
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'old-view' } });
    await service.cache.create({ userId: a.user.id, generation: c.generation, calendarId: c.calendarId, kind: 'view', snapshot: 'old-view', eventId: 'old', data: event('old'), expiresAt: new Date(Date.now() + 86400000) });
    handler = async path => { if (path.includes('pageToken=')) throw new CalendarFailure('PERMISSION_REQUIRED', 403); return { items: [event('new')], nextPageToken: 'second' }; };
    const job = await jobFor(a, 'view', { startDate: '2026-10-12', endDate: '2026-10-19' }); await startWorker(); await state(job._id, 'paused');
    expect((await service.events(a.user.id)).items.map((x: any) => x.id)).toEqual(['old']);
  });
  it('retry budget is durable and stops instead of creating unbounded cycles', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'view', { startDate: '2026-10-12', endDate: '2026-10-19' });
    failure = new CalendarFailure('RATE_LIMITED', 429, 180000); await startWorker();
    const waiting = await state(job._id, 'waiting'); expect(waiting.retries).toBe(1); expect(waiting.dueAt.getTime()).toBeGreaterThan(Date.now() + 170000);
    expect((await service.status(a.user.id)).retryAt).toEqual(waiting.dueAt);
    const count = await service.jobs.countDocuments({ userId: a.user.id });
    expect((await service.requestSync(a.user.id, { startDate: '2026-11-01', endDate: '2026-11-08' })).accepted).toBe(false);
    expect(await service.jobs.countDocuments({ userId: a.user.id })).toBe(count);
    await service.requestSync(a.user.id, { startDate: '2026-11-01', endDate: '2026-11-08' }, true);
    expect((await service.current(a.user.id)).viewWindow).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-08' });
    expect((await service.current(a.user.id)).viewHintAt).toBeInstanceOf(Date);
    expect(await service.jobs.countDocuments({ userId: a.user.id })).toBe(count);
    await service.jobs.updateOne({ _id: job._id }, { $set: { state: 'pending', dueAt: new Date() } }); await worker!.tick();
    const blocked = await state(job._id, 'waiting'); expect(blocked.dueAt.getTime()).toBeGreaterThan(Date.now() + 160000);
    expect(calls.filter(x => x.path.includes('/events?'))).toHaveLength(1);
    // Simulate provider wait expiry explicitly; moving only a job must not bypass connection backoff.
    await service.connections.updateOne({ userId: a.user.id }, { $set: { pauseUntil: new Date(0) } });
    await service.jobs.updateOne({ _id: job._id }, { $set: { state: 'pending', retries: 3, dueAt: new Date() } }); await worker!.tick(); const failed = await state(job._id, 'failed');
    expect(failed.retries).toBe(3); expect(calls.filter(x => x.path.includes('/events?'))).toHaveLength(2);
  });
  it('refreshes one 401 under lease and repeats only the same provider request once', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync'); let reads = 0;
    handler = async () => { reads++; if (reads === 1) throw new CalendarFailure('RECONNECT_REQUIRED', 401); return { items: [], nextSyncToken: 'after-refresh' }; };
    await startWorker(); await state(job._id, 'done'); expect(reads).toBe(2);
    expect(config.decrypt((await service.current(a.user.id)).credentials!).accessToken).toBe('synthetic-refreshed');
  });
  it('repeated401 pauses for reconnect instead of refreshing forever', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync'); let reads = 0;
    handler = async () => { reads++; throw new CalendarFailure('RECONNECT_REQUIRED', 401); };
    await startWorker(); await state(job._id, 'paused'); expect(reads).toBe(2); expect((await service.status(a.user.id)).status).toBe('reconnect_required');
  });
  it('daily quota pauses connection and globally blocks provider admission without fake reset', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync'); failure = new CalendarFailure('QUOTA_PAUSED', 403);
    await startWorker(); await state(job._id, 'paused'); expect((await service.status(a.user.id)).status).toBe('quota_paused');
    await expect(quota.reserve('different-google-account')).rejects.toMatchObject({ code: 'QUOTA_PAUSED' });
    expect(await (await quota.connect()).pttl('lens-calendar:breaker')).toBe(-1);
  });
  it('atomic Redis limiter counts each page and weighted PATCH, refuses service outage', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 4 });
    await quota.reserve('account-a', 3); await expect(quota.reserve('account-a', 1)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await quota.reserve('account-b', 1); await expect(quota.reserve('account-c', 1)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(await (await quota.connect()).zcard('lens-calendar:rolling:project')).toBe(4);
  });
  it('admits weighted concurrent calls atomically across shared project and account rolling budgets', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 5 });
    const results = await Promise.allSettled(['a', 'a', 'b', 'b'].map(owner => quota.reserve(owner, 2)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2);
    const redis = await quota.connect(); expect(await redis.zcard('lens-calendar:rolling:project')).toBe(4);
    expect(await redis.zcard('lens-calendar:rolling:user:a')).toBeLessThanOrEqual(3); expect(await redis.zcard('lens-calendar:rolling:user:b')).toBeLessThanOrEqual(3);
  });
  it('monitors real project budget and records local rejections without spending or enumerating account buckets', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 4 });
    expect(await quota.monitoring()).toMatchObject({ configured: true, ok: true, used: 0, observedSince: null });
    await quota.reserve('synthetic-private-account', 3);
    await expect(quota.reserve('synthetic-private-account')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await quota.reserve('another-account');
    await expect(quota.reserve('third-account')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const redis = await quota.connect(), before = await redis.zrange('lens-calendar:rolling:project', 0, -1, 'WITHSCORES');
    const snapshot = await quota.monitoring();
    expect(snapshot).toMatchObject({ configured: true, ok: true, used: 4, blocked: true, quotaPaused: false, policy: { projectPerMinute: 4, connectionPerMinute: 3 } });
    expect(snapshot.retryAt).toEqual(expect.any(String));
    expect(snapshot.history?.reduce((n, day) => n + day.lensRate, 0)).toBe(2);
    expect(await redis.zrange('lens-calendar:rolling:project', 0, -1, 'WITHSCORES')).toEqual(before);
    expect(JSON.stringify(snapshot)).not.toContain('synthetic-private-account');
    expect(await redis.ttl('lens-calendar:observability:' + new Date().toISOString().slice(0, 10))).toBeGreaterThan(7 * 86400);
  });
  it('observes actual Google boundary errors separately and preserves retry/unknown-write semantics', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { errors: [{ reason: 'rateLimitExceeded' }] } }), { status: 429, headers: { 'Retry-After': '90' } });
    try {
      const realTransport = new GoogleCalendarTransport(config, quota);
      await expect(realTransport.call('synthetic-owner', 'synthetic-token', 'calendars/test/events', 'POST', {})).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 90000, unknown: true });
      const snapshot = await quota.monitoring();
      expect(snapshot.history?.reduce((n, day) => n + day.googleRate, 0)).toBe(1);
      expect(snapshot.history?.reduce((n, day) => n + day.lensRate, 0)).toBe(0);
      expect(JSON.stringify(snapshot)).not.toMatch(/synthetic-token|synthetic-owner|calendars\/test/);
    } finally { globalThis.fetch = original; }
  });
  it('keeps unknown quota reset unknown and never resets breaker or persistent legacy budgets', async () => {
    Object.assign(config, { projectPerMinute: 3 }); const redis = await quota.connect();
    await redis.set('lens-calendar:project-minute', '3');
    expect(await quota.monitoring()).toMatchObject({ ok: true, used: 3, blocked: true, quotaPaused: false, retryAt: null });
    await quota.pauseProject();
    expect(await quota.monitoring()).toMatchObject({ ok: true, blocked: true, quotaPaused: true, retryAt: null });
    expect(await redis.pttl('lens-calendar:breaker')).toBe(-1); expect(await redis.get('lens-calendar:project-minute')).toBe('3');
  });
  it('reports corrupt telemetry as unavailable and cannot turn a denied request into an admitted one', async () => {
    Object.assign(config, { projectPerMinute: 3, connectionPerMinute: 3 });
    await quota.reserve('owner', 3); const redis = await quota.connect();
    await redis.set('lens-calendar:observability:' + new Date().toISOString().slice(0, 10), 'wrong-type');
    await expect(quota.reserve('owner')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(await quota.monitoring()).toMatchObject({ configured: true, ok: false });
    expect(await redis.zcard('lens-calendar:rolling:project')).toBe(3);
  });
  it('exposes rate monitoring only through an authenticated admin status without personal data', async () => {
    const viewer = await account();
    await http().get('/v1/admin/status').expect(401);
    await http().get('/v1/admin/status').set('Authorization', 'Bearer ' + viewer.accessToken).expect(403);
    await service.users.updateOne({ _id: viewer.user.id }, { $set: { roles: ['user', 'viewer'] } });
    const body = (await http().get('/v1/admin/status').set('Authorization', 'Bearer ' + viewer.accessToken).expect(200)).body;
    expect(body.rateLimits.calendar).toMatchObject({ configured: true, ok: true, used: 0 });
    expect(JSON.stringify(body)).not.toContain(viewer.user.id);
  });
  it('expires only old rolling units and availability never spends a provider request', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 4 });
    await quota.reserve('rolling', 3); const redis = await quota.connect();
    expect((await quota.availability('rolling')).blocked).toBe(true);
    expect(await redis.zcard('lens-calendar:rolling:user:rolling')).toBe(3);
    const first = (await redis.zrange('lens-calendar:rolling:user:rolling', 0, 0))[0];
    // Admission uses Redis TIME; the Windows host and Docker clock need not be identical.
    const [seconds, micros] = await redis.time();
    const expiredAt = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000) - 60001;
    await redis.zadd('lens-calendar:rolling:user:rolling', expiredAt, first); await redis.zadd('lens-calendar:rolling:project', expiredAt, first);
    expect((await quota.availability('rolling')).blocked).toBe(false);
    await quota.reserve('rolling'); expect(await redis.zcard('lens-calendar:rolling:user:rolling')).toBe(3);
  });
  it('honors unexpired legacy counters without clearing or restarting their migration window', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 3 }); const redis = await quota.connect();
    await redis.set('lens-calendar:project-minute', '2', 'PX', 5000); await redis.set('lens-calendar:user-minute:legacy', '2', 'PX', 5000);
    await quota.reserve('legacy'); const gate = await quota.availability('legacy');
    expect(gate.blocked).toBe(true); expect(gate.reason).toBe('budget'); expect(gate.retryAt).not.toBeNull();
    expect(await redis.get('lens-calendar:project-minute')).toBe('2'); expect(await redis.pttl('lens-calendar:project-minute')).toBeLessThanOrEqual(5000);
    await redis.pexpire('lens-calendar:project-minute', 1); await redis.pexpire('lens-calendar:user-minute:legacy', 1);
    await new Promise(resolve => setTimeout(resolve, 20)); expect((await quota.availability('legacy')).blocked).toBe(false);
  });
  it('does not guess reset for persistent legacy exhaustion and fails honestly on a closed real Redis connection', async () => {
    Object.assign(config, { connectionPerMinute: 3, projectPerMinute: 3 }); const redis = await quota.connect();
    await redis.set('lens-calendar:user-minute:legacy-unknown', '3');
    expect(await quota.availability('legacy-unknown')).toEqual({ blocked: true, reason: 'quota', retryAt: null });
    const down = new CalendarQuota(config); await down.connect(); await down.onModuleDestroy();
    await expect(down.availability('owner')).rejects.toMatchObject({ code: 'TRANSPORT_UNAVAILABLE' });
    await expect(down.reserve('owner')).rejects.toMatchObject({ code: 'TRANSPORT_UNAVAILABLE' });
  });
  it('blocks manual refresh only when its actual request budget is exhausted, not by the auto cooldown', async () => {
    const a = await account(); await connect(a); Object.assign(config, { connectionPerMinute: 3 });
    const c = await service.current(a.user.id); await quota.reserve(c.quotaIdentity || a.user.id, 2);
    const gate = await service.status(a.user.id); expect(gate.manualRefresh.blocked).toBe(true); expect(gate.manualRefresh.reason).toBe('budget');
    expect((await service.requestSync(a.user.id, { startDate: '2026-10-12', endDate: '2026-10-19' })).accepted).toBe(false);
    expect(await service.jobs.countDocuments({ userId: a.user.id, kind: 'view' })).toBe(0);
  });
  it('lets manual refresh expedite an automatically delayed view without creating a duplicate job', async () => {
    const a = await account(); await connect(a); const range = { startDate: '2026-10-12', endDate: '2026-10-19' };
    const first = await service.requestSync(a.user.id, { ...range, trigger: 'automatic' });
    const future = new Date(Date.now() + 60000); await service.jobs.updateOne({ _id: first.syncJob!.id }, { $set: { dueAt: future } });
    await service.requestSync(a.user.id, range);
    const job = await service.jobs.findById(first.syncJob!.id); expect(job!.dueAt.getTime()).toBeLessThan(future.getTime() - 50000);
    expect(await service.jobs.countDocuments({ userId: a.user.id, kind: 'view' })).toBe(1);
  });
  it('second consumer cannot own singleton and stale running job is reclaimed from durable outbox', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync');
    await service.jobs.updateOne({ _id: job._id }, { $set: { state: 'running', lease: 'dead-process', leaseUntil: new Date(Date.now() - 1000) } });
    await startWorker(); await state(job._id, 'done');
    const other = new CalendarWorkerRuntime(service, quota, webhook); expect(await other.start()).toBe(false); await other.stop();
    expect(await (await quota.connect()).hget('bull:lens-jobs:meta', 'concurrency')).toBe('3');
  });
  it('caps the single consumer at three active jobs on the real shared queue', async () => {
    const accounts = await Promise.all(Array.from({ length: 6 }, () => account()));
    for (const a of accounts) await connect(a);
    await startWorker();
    let release!: () => void, active = 0, peak = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    handler = async (_path, method, body) => {
      if (method !== 'POST') return { items: [], nextSyncToken: 'empty' };
      active++; peak = Math.max(peak, active); await gate; active--;
      return { ...body, etag: '"confirmed"' };
    };
    try {
      await Promise.all(accounts.map(a => post('events', a.accessToken, input()).expect(201)));
      const deadline = Date.now() + 3000;
      while (active < 3 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      expect(active).toBe(3); expect(peak).toBe(3);
    } finally { release(); }
    const jobs = await service.jobs.find({ kind: 'create' });
    for (const job of jobs) await state(job._id, 'done');
    expect(peak).toBe(3);
  });
  it('keeps the committed outbox recoverable when the immediate producer is closed', async () => {
    const a = await account(); await connect(a);
    await service.dispatch.enqueue('synthetic-no-domain-job', 0);
    await service.dispatch.onModuleDestroy();
    await post('events', a.accessToken, input()).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id, kind: 'create' });
    expect(job?.state).toBe('pending');
    await startWorker(); await state(job!._id, 'done');
    expect(provider.size).toBe(1);
  });
  it('disconnect fences old generation, cleans private data and never deletes provider events', async () => {
    const a = await account(); await connect(a); await post('events', a.accessToken, input()).expect(201);
    const job = await service.jobs.findOne({ userId: a.user.id }); await request(app.getHttpServer()).delete('/v1/calendar/connections').auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect((await service.jobs.findById(job!._id))?.state).toBe('cancelled'); expect((await service.connections.findOne({ userId: a.user.id }).select('+credentials'))?.credentials).toBeUndefined();
    expect(calls.some(x => x.method === 'DELETE')).toBe(false); expect((await service.status(a.user.id)).status).toBe('disconnected');
  });
  it('scrubs completed events and retries old channel cleanup after reconnect', async () => {
    const a = await account(); await connect(a);
    const old = await service.current(a.user.id);
    await service.jobs.create({ ...service.makeJob(old, 'create', { summary: 'Old private event' }),
      state: 'done', result: event('old-event'), eventId: 'old-event' });
    await webhook.channels.create({ _id: 'old-channel', userId: a.user.id, generation: old.generation,
      calendarId: old.calendarId, tokenHash: 'synthetic', resourceId: 'old-resource', active: true,
      expiresAt: new Date(Date.now() + 60000) });
    const response = await request(app.getHttpServer()).delete('/v1/calendar/connections')
      .auth(a.accessToken, { type: 'bearer' }).expect(200);
    expect(response.body.googlePermissionRemoval).toBe('manual');
    const completed = await service.jobs.findOne({ userId: a.user.id, kind: 'create' }).select('+payload');
    expect(completed?.result).toBeUndefined();
    expect(completed?.payload).toBeUndefined();
    expect(await webhook.channels.countDocuments({ userId: a.user.id })).toBe(0);
    await connect(a);
    const current = await service.current(a.user.id);
    await service.disconnect(a.user.id, old.generation);
    expect((await service.current(a.user.id)).generation).toBe(current.generation);
    let attempts = 0;
    handler = async (path, method, body) => {
      expect([path, method, body]).toEqual(['channels/stop', 'POST', { id: 'old-channel', resourceId: 'old-resource' }]);
      if (++attempts === 1) throw new CalendarFailure('PROVIDER_TEMPORARY');
      return {};
    };
    const job = (await service.jobs.findOne({ userId: a.user.id, kind: 'disconnect-cleanup' }))!;
    await startWorker();
    await state(job._id, 'waiting');
    await service.jobs.updateOne({ _id: job._id }, { $set: { dueAt: new Date() } });
    await worker!.tick();
    await state(job._id, 'done');
    expect(attempts).toBe(2);
    expect((await service.jobs.findById(job._id).select('+payload'))?.payload).toBeUndefined();
    expect((await service.current(a.user.id)).generation).toBe(current.generation);
  });
  it('exports only current owner cache, including during quota pause, and refuses after disconnect', async () => {
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await service.connections.updateOne({ userId: a.user.id }, { $set: {
      status: 'quota_paused', viewRevision: 'csv-view',
      viewWindow: { startDate: '2026-10-01', endDate: '2026-11-30', timezone: 'UTC' },
    } });
    const cache = { userId: a.user.id, generation: c.generation, calendarId: c.calendarId,
      kind: 'view', snapshot: 'csv-view', expiresAt: new Date(Date.now() + 60_000) };
    await service.cache.create({ ...cache, eventId: 'own', data: { ...event('own'), summary: 'Own event' } });
    await service.cache.create({ ...cache, userId: 'other-owner', eventId: 'foreign', data: event('foreign') });
    await service.cache.create({ ...cache, eventId: 'expired', data: event('expired'), expiresAt: new Date(0) });
    expect(await service.exportCached(a.user.id)).toMatchObject({
      partial: true, truncated: false, startDate: '2026-10-01', endDate: '2026-11-30', items: [{ title: 'Own event' }],
    });
    await service.disconnect(a.user.id);
    await expect(service.exportCached(a.user.id)).rejects.toMatchObject({ response: { code: 'CALENDAR_EXPORT_UNAVAILABLE' } });
  });
  it('does not expose expired cache while Mongo TTL cleanup is delayed', async () => {
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewRevision: 'expired-view' } });
    await service.cache.create({ userId: a.user.id, generation: c.generation, calendarId: c.calendarId, kind: 'view', snapshot: 'expired-view', eventId: 'expired', data: event('expired'), expiresAt: new Date(Date.now() - 1000) });
    expect((await service.events(a.user.id)).items).toEqual([]);
  });
  it('account deletion removes Calendar data in same transaction and old result cannot resurrect it', async () => {
    const a = await account(); await connect(a); await post('events', a.accessToken, input()).expect(201);
    await request(app.getHttpServer()).delete('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).send({ currentPassword: 'Synthetic-calendar-password-2026!' }).expect(200);
    expect(await service.connections.countDocuments({ userId: a.user.id })).toBe(0); expect(await service.jobs.countDocuments({ userId: a.user.id })).toBe(0);
    expect(calls.some(x => x.method === 'DELETE')).toBe(false);
  });
  it('local mode refuses webhook and never registers watches', async () => {
    await request(app.getHttpServer()).post('/v1/integrations/google-calendar/webhook').expect(404);
    const a = await account(); await connect(a); await startWorker(); expect(await service.jobs.countDocuments({ kind: 'watch' })).toBe(0);
  });
  it('binds initial sync before watch response and ignores duplicates/order without trusting body owner', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    let binding: any;
    await webhook.watch(c, async (_path, _method, body: any) => {
      binding = body;
      await webhook.receive({ 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token, 'x-goog-resource-id': 'resource1', 'x-goog-resource-state': 'sync' });
      return { resourceId: 'resource1', expiration: String(Date.now() + 86400000) };
    });
    const headers = { 'x-goog-channel-id': binding.id, 'x-goog-channel-token': binding.token, 'x-goog-resource-id': 'resource1', 'x-goog-resource-state': 'exists', 'x-goog-message-number': '10' };
    await expect(webhook.receive(headers)).resolves.toEqual({ ok: true }); await expect(webhook.receive({ ...headers, 'x-goog-message-number': '2' })).resolves.toEqual({ ok: true });
    await expect(webhook.receive({ ...headers, 'x-goog-channel-token': 'wrong' })).rejects.toThrow();
    await expect(webhook.receive({ ...headers, 'x-goog-resource-id': 'forged' })).rejects.toThrow();
    expect((await service.current(a.user.id)).syncToken).toBeUndefined();
    const renewCalls: string[] = [];
    await webhook.watch(c, async (path, _method, body: any) => { renewCalls.push(path); return path === 'channels/stop' ? {} : { resourceId: 'resource2', expiration: String(Date.now() + 86400000) }; });
    expect(renewCalls).toContain('channels/stop');
  });
  it('uses actual provider expiration, rotates unique channels and schedules short lifetimes before expiry', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    const ids: string[] = [], stops: string[] = [];
    const expiration = Date.now() + 7_200_000;
    await webhook.watch(c, async (path, _method, body: any) => {
      ids.push(body.id); return { resourceId: 'shared-resource', expiration: String(expiration) };
    });
    expect((await service.current(a.user.id)).watchDueAt?.getTime()).toBe(expiration - 3_600_000);
    const shortExpiration = Date.now() + 30_000;
    await webhook.watch(c, async (path, _method, body: any) => {
      if (path === 'channels/stop') { stops.push(body.id); return {}; }
      ids.push(body.id); return { resourceId: 'shared-resource', expiration: shortExpiration };
    });
    expect(ids[0]).not.toBe(ids[1]); expect(stops).toEqual([ids[0]]);
    const latest = await webhook.channels.findById(ids[1]);
    expect(latest?.expiresAt.getTime()).toBe(shortExpiration);
    const due = (await service.current(a.user.id)).watchDueAt!.getTime();
    expect(due).toBeGreaterThan(Date.now()); expect(due).toBeLessThan(shortExpiration);
  });
  it('rejects malformed/expired replacement metadata without replacing a valid watch or stopping it', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await webhook.watch(c, async () => ({ resourceId: 'old-valid', expiration: String(Date.now() + 86_400_000) }));
    const due = (await service.current(a.user.id)).watchDueAt!.getTime();
    const invalid = [null, {}, { resourceId: 123 }, { resourceId: {} }, { resourceId: ' ' }, { resourceId: 'x'.repeat(1025) },
      { resourceId: 'bad\nresource' }, ...['NaN', '-1', '', ' ', '1.5', '1e15', '9007199254740991', '8640000000000001',
        Date.now()-1000, Infinity, true, null, {}].map(expiration=>({ resourceId: 'new', expiration }))];
    for (const override of invalid) {
      const paths: string[] = [];
      await expect(webhook.watch(c, async path => { paths.push(path); return override === null ? null
        : { expiration: String(Date.now()+86_400_000), ...override }; })).rejects.toMatchObject({ code: 'PROVIDER_INVALID' });
      expect(paths.some(path=>path==='channels/stop')).toBe(false);
      expect((await service.current(a.user.id)).watchDueAt!.getTime()).toBe(due);
      expect(await webhook.channels.countDocuments({ active: true })).toBe(1);
      expect((await webhook.channels.findOne({ active: true }))?.resourceId).toBe('old-valid');
    }
  });
  it.each(['disconnect', 'generation', 'calendar', 'lease'] as const)('refuses late watch completion after %s changes at the provider boundary', async change => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a);
    if (change === 'lease') await service.connections.updateOne({ userId: a.user.id }, { $set: { lease: 'original', leaseUntil: new Date(Date.now()+60_000) } });
    const c = await service.current(a.user.id); const paths: string[] = [];
    await expect(webhook.watch(c, async path => {
      paths.push(path);
      if (change === 'disconnect') await service.disconnect(a.user.id);
      if (change === 'generation') await service.connections.updateOne({ userId: a.user.id }, { $inc: { generation: 1 } });
      if (change === 'calendar') await service.connections.updateOne({ userId: a.user.id }, { $set: { calendarId: 'changed' } });
      if (change === 'lease') await service.connections.updateOne({ userId: a.user.id }, { $set: { lease: 'replacement' } });
      return { resourceId: 'late', expiration: String(Date.now()+86_400_000) };
    })).rejects.toMatchObject({ code: 'CONNECTION_CHANGED' });
    expect(await webhook.channels.countDocuments({ active: true })).toBe(0);
    expect((await service.connections.findOne({ userId: a.user.id }))?.watchDueAt).toBeUndefined();
    expect(paths).toHaveLength(1); expect(paths[0]).toContain('/events/watch');
  });
  it('refuses an already stale connection before creating a pending channel or calling Google', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await service.disconnect(a.user.id); let invoked = false;
    await expect(webhook.watch(c, async () => { invoked = true; return {}; })).rejects.toMatchObject({ code: 'CONNECTION_CHANGED' });
    expect(invoked).toBe(false); expect(await webhook.channels.countDocuments({})).toBe(0);
  });
  it('retains valid overlap if stopping the old provider channel fails', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    await webhook.watch(c, async () => ({ resourceId: 'old', expiration: String(Date.now()+86_400_000) }));
    await webhook.watch(c, async path => {
      if (path === 'channels/stop') throw new CalendarFailure('PROVIDER_TEMPORARY');
      return { resourceId: 'new', expiration: String(Date.now()+86_400_000) };
    });
    expect(await webhook.channels.countDocuments({ active: true })).toBe(2);
    expect((await service.current(a.user.id)).watchDueAt!.getTime()).toBeGreaterThan(Date.now());
    expect(calls.some(call=>call.method==='DELETE')).toBe(false);
  });
  it.each(['expired', 'inactive', 'generation'] as const)('rejects %s notification bindings even before Mongo TTL removes them', async change => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    let headers: Record<string,string> = {};
    await webhook.watch(c, async (_path,_method,body:any) => {
      headers = { 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token, 'x-goog-resource-id': 'source', 'x-goog-resource-state': 'exists' };
      return { resourceId: 'source', expiration: String(Date.now()+86_400_000) };
    });
    if (change === 'expired') await webhook.channels.updateOne({ _id: headers['x-goog-channel-id'] }, { $set: { expiresAt: new Date(Date.now()-1000) } });
    if (change === 'inactive') await webhook.channels.updateOne({ _id: headers['x-goog-channel-id'] }, { $set: { active: false } });
    if (change === 'generation') await service.connections.updateOne({ userId: a.user.id }, { $inc: { generation: 1 } });
    const before = await service.connections.findOne({ userId: a.user.id });
    await request(app.getHttpServer()).post('/v1/integrations/google-calendar/webhook').set(headers).expect(404);
    expect((await service.connections.findOne({ userId: a.user.id }))?.nextSyncAt).toEqual(before?.nextSyncAt);
    expect(await service.jobs.countDocuments({})).toBe(0);
  });
  it.each(['expired', 'inactive'] as const)('rechecks %s binding inside the transaction after a successful authentication read', async change => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a); const c = await service.current(a.user.id);
    let headers: Record<string,string> = {};
    await webhook.watch(c, async (_path,_method,body:any) => {
      headers = { 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token, 'x-goog-resource-id': 'concurrent', 'x-goog-resource-state': 'exists' };
      return { resourceId: 'concurrent', expiration: String(Date.now()+86_400_000) };
    });
    const before = await service.connections.findOne({ userId: a.user.id });
    let invalidated = false;
    afterChannelRead = async document => {
      if (document?._id !== headers['x-goog-channel-id']) return;
      afterChannelRead = undefined; // Only this authentication snapshot; actual writes remain real.
      expect(document.active).toBe(true); expect(document.expiresAt.getTime()).toBeGreaterThan(Date.now());
      await webhook.channels.collection.updateOne({ _id: document._id }, { $set: change === 'expired'
        ? { expiresAt: new Date(Date.now()-1000) } : { active: false } });
      invalidated = true;
    };
    try { await request(app.getHttpServer()).post('/v1/integrations/google-calendar/webhook').set(headers).expect(404); }
    finally { afterChannelRead = undefined; }
    expect(invalidated).toBe(true);
    expect((await service.connections.findOne({ userId: a.user.id }))?.nextSyncAt).toEqual(before?.nextSyncAt);
    expect(await service.jobs.countDocuments({})).toBe(0);
  });
  it.each(['singleton', 'job'] as const)('does not publish watch success after real %s lease loss while Google is in flight', async change => {
    const a = await account(); await connect(a); await startWorker();
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    let entered!: () => void, release!: () => void;
    const waiting = new Promise<void>(resolve=>{ entered=resolve; }), held = new Promise<void>(resolve=>{ release=resolve; });
    handler = async path => { if (path.endsWith('/events/watch')) { entered(); await held; return { resourceId: 'lost-lease', expiration: String(Date.now()+86_400_000) }; } return {}; };
    const c = await service.current(a.user.id); const job = await service.jobs.create(service.makeJob(c,'watch'));
    const running = worker!.process(job._id);
    await waiting;
    try {
      if (change === 'singleton') await (await quota.connect()).set('lens-worker:singleton','replacement-owner','PX',45_000);
      else await service.jobs.updateOne({ _id: job._id }, { $set: { lease: 'replacement-job-lease' } });
    } finally { release(); }
    await running;
    expect((await service.jobs.findById(job._id))?.state).not.toBe('done');
    expect((await service.current(a.user.id)).watchDueAt).toBeUndefined();
    expect(await webhook.channels.countDocuments({ active: true })).toBe(0);
    expect(calls.filter(call=>call.method==='POST').every(call=>call.path.endsWith('/events/watch'))).toBe(true);
  });
  it('renews only due watches and reconciles missed hints with finite next due time and no event writes', async () => {
    const a = await account(); await connect(a); await startWorker();
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    handler = async path => path.endsWith('/events/watch') ? { resourceId: 'scheduled', expiration: String(Date.now()+86_400_000) }
      : { items: [event('external-after-missed-hint')], nextSyncToken: 'reconciled' };
    const before = Date.now();
    await service.connections.updateOne({ userId: a.user.id }, { $set: { nextSyncAt: new Date(before-1000), watchDueAt: new Date(before-1000) } });
    await worker!.tick();
    const jobs = await service.jobs.find({ userId: a.user.id });
    expect(jobs.filter(job=>job.kind==='sync')).toHaveLength(1); expect(jobs.filter(job=>job.kind==='watch')).toHaveLength(1);
    for (const job of jobs) await scheduledDone(job._id);
    const c = await service.current(a.user.id);
    expect(c.syncToken).toBe('reconciled'); expect(c.watchDueAt!.getTime()).toBeGreaterThan(before);
    expect(c.nextSyncAt!.getTime()).toBeGreaterThanOrEqual(before+675_000);
    expect(c.nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now()+1_125_000);
    await worker!.tick(); expect(await service.jobs.countDocuments({ userId: a.user.id })).toBe(jobs.length);
    expect(calls.every(call=>call.method==='GET'||call.path.endsWith('/events/watch'))).toBe(true);
  });
  it('keeps a webhook dirty hint while sync runs and schedules a follow-up pass after it finishes', async () => {
    const a = await account(); await connect(a); await startWorker();
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const c = await service.current(a.user.id); let headers: Record<string,string> = {};
    await webhook.watch(c, async (_path,_method,body:any) => { headers = { 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token,
      'x-goog-resource-id': 'dirty', 'x-goog-resource-state': 'exists' }; return { resourceId: 'dirty', expiration: String(Date.now()+86_400_000) }; });
    const running = await service.jobs.create({ ...service.makeJob(c,'sync'), state:'running', lease:'synthetic-inflight', leaseUntil:new Date(Date.now()+60_000) });
    await webhook.receive(headers); await webhook.receive(headers); await worker!.tick();
    expect(await service.jobs.countDocuments({ userId:a.user.id, kind:'sync' })).toBe(1);
    expect((await service.current(a.user.id)).nextSyncAt!.getTime()).toBeLessThanOrEqual(Date.now());
    await service.jobs.updateOne({ _id:running._id }, { $set:{state:'done'} });
    await worker!.tick();
    const next = await service.jobs.findOne({ userId:a.user.id, kind:'sync', _id:{$ne:running._id} });
    expect(next).toBeTruthy(); await scheduledDone(next!._id);
    expect(calls.every(call=>call.method==='GET')).toBe(true);
  });
  it('refreshes the current agenda after a bound external-change webhook without any event write', async () => {
    Object.assign(config, { webhookUrl: 'https://calendar.example/v1/integrations/google-calendar/webhook' });
    const a = await account(); await connect(a);
    await service.connections.updateOne({ userId: a.user.id }, { $set: { viewWindow: { startDate: '2026-10-12', endDate: '2026-10-19' } } });
    const c = await service.current(a.user.id); let headers: Record<string, string> = {};
    await webhook.watch(c, async (_path, _method, body: any) => {
      headers = { 'x-goog-channel-id': body.id, 'x-goog-channel-token': body.token, 'x-goog-resource-id': 'synthetic-webhook', 'x-goog-resource-state': 'exists' };
      return { resourceId: 'synthetic-webhook', expiration: String(Date.now() + 86400000) };
    });
    await startWorker();
    handler = async path => path.includes('/events?') ? { items: [{ ...event('external-change'), summary: 'Externally updated' }], nextSyncToken: 'new-external-cursor' } : {};
    await webhook.receive(headers); await worker!.tick();
    const jobs = await service.jobs.find({ userId: a.user.id, kind: { $in: ['sync', 'view'] } });
    // The webhook's view job is dispatched to the live consumer at once. When it finishes before
    // this tick's reconcile, reconcile sees no active view and adds one more read-only view, so
    // the order of the two decides between 2 and 3 jobs. Assert both kinds, at most one extra view.
    expect([...new Set(jobs.map(job => job.kind))].sort()).toEqual(['sync', 'view']);
    expect(jobs.filter(job => job.kind === 'view').length).toBeLessThanOrEqual(2);
    // Two kinds share a connection lease. Advance only the synthetic contention/cooldown
    // delay, leaving provider retry/backoff tests independent and unchanged.
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await service.jobs.countDocuments({ _id: { $in: jobs.map(job => job._id) }, state: 'done' }) === jobs.length) break;
      await service.jobs.updateMany({ _id: { $in: jobs.map(job => job._id) }, state: { $in: ['pending', 'waiting'] } }, { $set: { dueAt: new Date() } });
      await worker!.tick(); await new Promise(resolve => setTimeout(resolve, 30));
    }
    expect(await service.jobs.countDocuments({ _id: { $in: jobs.map(job => job._id) }, state: 'done' })).toBe(jobs.length);
    const agenda = (await request(app.getHttpServer()).get('/v1/calendar/events').auth(a.accessToken, { type: 'bearer' }).expect(200)).body;
    expect(agenda.items).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Externally updated' })]));
    expect(agenda.lastSyncedAt).toBeTruthy(); expect(calls.some(call => call.method !== 'GET')).toBe(false);
  });
  it('returns the connected primary account email independently of the selected calendar name and clears it on disconnect', async () => {
    const a = await account(), b = await account();
    handler = async path => {
      if (path === 'users/me/calendarList/primary') return { id: 'calendar-owner@example.com', accessRole: 'owner', timeZone: 'UTC' };
      if (path === 'users/me/calendarList/owned') return { id: 'owned', summary: 'Team schedule', accessRole: 'owner', timeZone: 'UTC' };
      if (path.startsWith('users/me/calendarList?')) return { items: [{ id: 'calendar-owner@example.com', primary: true, accessRole: 'owner', summary: 'Primary', timeZone: 'UTC' }] };
      return {};
    };
    await connect(a);
    const status = await service.status(a.user.id);
    expect(status.accountEmail).toBe('calendar-owner@example.com'); expect(status.calendarName).toBe('Team schedule');
    expect((await service.status(b.user.id)).accountEmail).toBeNull();
    // Existing connections can backfill from an explicit calendar-list request,
    // not from every status poll and without requesting additional OAuth scopes.
    await service.connections.updateOne({ userId: a.user.id }, { $unset: { accountEmail: 1 } });
    await post('calendars/list', a.accessToken).expect(201); expect((await service.status(a.user.id)).accountEmail).toBe('calendar-owner@example.com');
    const count = calls.length; await service.status(a.user.id); expect(calls).toHaveLength(count);
    await service.disconnect(a.user.id); expect((await service.status(a.user.id)).accountEmail).toBeNull();
    expect(calls.every(call => call.method === 'GET')).toBe(true);
  });
  it('validates date, wall timezone/DST and all-day exclusive end without changing date', () => {
    expect(validDate('2028-02-29')).toBe(true); expect(validDate('2026-02-29')).toBe(false);
    expect(wallTime('2026-10-13', '09:00', 'Asia/Ho_Chi_Minh')).toBe('2026-10-13T02:00:00.000Z');
    expect(() => wallTime('2026-03-08', '02:30', 'America/New_York')).toThrow();
    expect(() => wallTime('2026-11-01', '01:30', 'America/New_York')).toThrow();
    expect(() => wallTime('2026-10-13', '09:00', 'not-a-zone')).toThrow();
    const allDay = toCalendarView({ id: 'day', start: { date: '2026-10-13' }, end: { date: '2026-10-15' } }, 'Pacific/Auckland');
    expect(allDay?.date).toBe('2026-10-13'); expect(allDay?.endDate).toBe('2026-10-15'); expect(allDay?.editable).toBe(true);
  });
  it('caps streamed provider responses and rejects invalid JSON without leaking contents', async () => {
    await expect(readGoogleJson(new Response('x'.repeat(2 * 1024 * 1024 + 1)))).rejects.toMatchObject({ code: 'PROVIDER_RESPONSE_LIMIT' });
    await expect(readGoogleJson(new Response('invalid'))).rejects.toMatchObject({ code: 'PROVIDER_INVALID' });
    await expect(readGoogleJson(new Response('{"items":[]}'))).resolves.toEqual({ items: [] });
    await expect(readGoogleJson(new Response(null, { status: 204 }))).resolves.toEqual({});
  });
  it('oversized event snapshot fails before publishing a successful cursor', async () => {
    const a = await account(); await connect(a); const job = await jobFor(a, 'sync');
    handler = async () => ({ items: Array.from({ length: 5001 }, (_, index) => event('event' + index)), nextSyncToken: 'must-not-publish' });
    await startWorker(); const failed = await state(job._id, 'failed'); expect(failed.error).toBe('CALENDAR_CACHE_LIMIT');
    expect((await service.current(a.user.id)).syncToken).toBeUndefined(); expect(await service.cache.countDocuments({ userId: a.user.id })).toBe(0);
  });
  it('classifies Google errors and backoff floors correctly', () => {
    expect(classifyGoogle(403, 'forbidden', null).code).toBe('PERMISSION_REQUIRED');
    expect(classifyGoogle(403, 'userRateLimitExceeded', '120').code).toBe('RATE_LIMITED');
    expect(classifyGoogle(410, 'deleted', null).code).toBe('EVENT_GONE');
    expect(classifyGoogle(412, 'conditionNotMet', null).code).toBe('EVENT_CONFLICT');
    expect(recoveryDelay(0, 0, () => 0)).toBe(60000); expect(recoveryDelay(1, 200000, () => 0)).toBe(200000);
    expect(recoveryDelay(2, 0, () => .99)).toBeGreaterThan(240000);
    expect(reconcileDelay(() => 0)).toBe(675000); expect(reconcileDelay(() => 1)).toBe(1125000);
    const encrypted = config.encrypt({ refreshToken: 'synthetic' }); expect(config.decrypt(encrypted)).toEqual({ refreshToken: 'synthetic' });
    const parts = encrypted.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    expect(() => config.decrypt(parts.join('.'))).toThrow();
  });
});
