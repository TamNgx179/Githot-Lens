import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { DynamicModule, INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { AI_CONFIG } from '../src/features/ai/ai.tokens.js';
import { readAiConfig } from '../src/features/ai/ai.config.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import type { AiRequest } from '../src/features/ai/ai.types.js';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import { CalendarService } from '../src/features/calendar/calendar.service.js';
import { CalendarDispatch } from '../src/features/calendar/calendar.dispatch.js';
import { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../src/features/calendar/calendar.worker.js';
import { CalendarWebhook } from '../src/features/calendar/calendar.webhook.js';
import { FeatureIntegrationModule } from '../src/feature-integration.module.js';
import { FeatureFlagsService } from '../src/features/feature-flags/services/feature-flags.service.js';
import { ZaloBotConfig } from '../src/features/zalo-bot/zalo-bot.config.js';
import { cleanDraft, ZaloBotProcessor, ZALO_LIMITS } from '../src/features/zalo-bot/zalo-bot.processor.js';
import { askReply, maskEmail, REPLY } from '../src/features/zalo-bot/zalo-bot.replies.js';
import { zaloLevel, ZaloBotStore } from '../src/features/zalo-bot/zalo-bot.store.js';
import { PUSH_DELIVERY } from '../src/features/notifications/adapters/push-delivery.js';
import { ZaloDraftPushDispatcher } from '../src/features/zalo-bot/zalo-draft-push.dispatcher.js';
import { ZaloBotPoller } from '../src/features/zalo-bot/zalo-bot.poller.js';
import { ZALO_LINK_PAGE } from '../src/features/zalo-bot/zalo-link.page.js';
import { describeShape, findEmails, stripCommand, stripMention, withoutEmails } from '../src/features/zalo-bot/zalo-bot.text.js';
import { ZaloBotTransport, type ZaloDelivery, type ZaloPoll } from '../src/features/zalo-bot/zalo-bot.transport.js';

const TOKEN = 'synthetic-bot-token-0001', SECRET = 'synthetic-webhook-secret-000000000001', BOT_URL = 'https://zalo.example.invalid/bot';
const PRIVATE_TEXT = 'Họp nhóm bí mật-7731', YEAR = new Date().getFullYear() + 1, DATE = `${YEAR}-01-15`;
const SENTENCE = `${PRIVATE_TEXT} ngày 15/1/${YEAR} từ 9h đến 10h`;
const enabled = { mode: 'webhook', botName: '', debugShape: false, enabled: true, token: TOKEN, webhookSecret: SECRET, botUrl: BOT_URL };
type Script = (request: AiRequest) => AsyncGenerator<any>;
const done = { type: 'complete', finishReason: 'stop', model: 'fake-1' };
const calls = (...list: Record<string, unknown>[]): Script => async function* () {
  for (const [index, args] of list.entries()) yield { type: 'tool_call', callId: `call-${index}`, name: 'propose_calendar_draft', arguments: args };
  yield done;
};
const says = (text: string): Script => async function* () { yield { type: 'delta', text }; yield done; };
const meeting = { title: PRIVATE_TEXT, date: DATE, start: '09:00', end: '10:00' };

describe('Zalo bot over HTTP, real Mongo replica set and Redis', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, store: ZaloBotStore, processor: ZaloBotProcessor, runtime: ReturnType<typeof configureApp>;
  let worker: CalendarWorkerRuntime | undefined;
  const config = Object.assign(new ZaloBotConfig(), enabled);
  const sent: { chatId: string; text: string }[] = [], aiRequests: AiRequest[] = [];
  let delivery: ZaloDelivery[] = [], script: Script = calls(meeting);
  const logs: string[] = [], spies: { mockRestore(): void }[] = [];
  let names: string[] = ['Bot Lịch Lens'], webhook: boolean | null = false, polls: ZaloPoll[] = [];
  const transport = { names: async () => names, webhookSet: async () => webhook, poll: async () => polls.shift() ?? { state: 'empty' as const }, send: async (chatId: string, text: string) => { sent.push({ chatId, text }); return delivery.shift() ?? 'sent'; } };
  const server = () => app.getHttpServer();
  const account = async () => (await request(server()).post('/v1/auth/register').set('X-Lens-Client', 'mobile')
    .send({ email: `zalo-${randomUUID()}@example.invalid`, password: 'Synthetic-zalo-password-2026!' }).expect(201)).body;
  const api = (who: any, method: 'get' | 'post' | 'delete', path: string) => request(server())[method](`/v1/zalo-bot/${path}`).auth(who.accessToken, { type: 'bearer' });
  const update = (zaloId: string, text: string | null, over: any = {}) => ({ event_name: over.event ?? (text === null ? 'message.image.received' : 'message.text.received'), extra: 'ignored',
    message: { message_id: over.id ?? randomUUID(), date: over.date ?? Date.now(), from: { id: zaloId, display_name: 'Synthetic Name', is_bot: false },
      chat: { id: over.chat ?? `chat-${zaloId}`, chat_type: over.type ?? 'PRIVATE' }, ...(text === null ? { photo_url: 'https://files.example.invalid/x.jpg' } : { text }) } });
  const hook = (body: any, secret: string | null = SECRET) => {
    const call = request(server()).post('/v1/integrations/zalo/webhook'); if (secret !== null) call.set('X-Bot-Api-Secret-Token', secret); return call.send(body);
  };
  const owned = async () => undefined;
  /** Same path as the worker (dispatch picks ids, process runs them), without waiting for its timers. */
  const drain = async () => {
    for (let round = 0; round < 30; round++) {
      const ids: string[] = []; await processor.dispatch({ add: async (_name: string, data: { id: string }) => { ids.push(data.id); } } as any);
      if (!ids.length) return; await Promise.all(ids.map(id => processor.process(id, owned)));
    }
    throw new Error('Zalo events did not settle');
  };
  const say = async (zaloId: string, text: string | null, over: any = {}) => { const from = sent.length; await hook(update(zaloId, text, over)).expect(200); await drain(); return sent.slice(from).map(item => item.text); };
  /** Sends a schedule and answers OK. Returns the answer to the OK. */
  const agree = async (zaloId: string, text: string, over: any = {}) => { await say(zaloId, text, over); return say(zaloId, 'OK', over); };
  const expireAsk = () => store.drafts.updateMany({ ask: { $exists: true } }, { $set: { 'ask.until': new Date(Date.now() - 1) } });
  const accept = { consent: true, disclosureVersion: 2 };
  /** Writes to the bot as an unlinked person and returns the one-time ticket from its answer. */
  const ticketFor = async (zaloId: string) => { const [text] = await say(zaloId, 'hi'); expect(text).toContain(`${ZALO_LINK_PAGE}#`); return text.split('#')[1]; };
  const link = async (who: any, zaloId = `z-${randomUUID()}`) => { const ticket = await ticketFor(zaloId); await api(who, 'post', 'link').send({ ticket, ...accept }).expect(204); await drain(); expect(sent.at(-1)!.text).toBe(REPLY.linked('z***@example.invalid')); return zaloId; };
  const due = () => store.events.updateMany({ state: 'pending' }, { $set: { dueAt: new Date(0) } });

  beforeAll(async () => {
    if (!process.env.CALENDAR_TEST_REDIS_URL || process.env.CALENDAR_TEST_ISOLATED !== 'true') throw new Error('Use the isolated backend runner.');
    process.env.CHAT_PRIVATE_DATA_PROVIDERS = 'fake'; process.env.LENS_CHAT_ENABLED = 'true';
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const auth = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_zalo'), jwtSecret: randomBytes(48).toString('base64url') });
    const original = (Reflect.getMetadata('imports', AppModule) as DynamicModule[]).find(value => value.module === FeatureIntegrationModule)!;
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideModule(original).useModule(FeatureIntegrationModule.register(true))
      .overrideProvider(Configuration).useValue(auth).overrideProvider(ZaloBotConfig).useValue(config).overrideProvider(ZaloBotTransport).useValue(transport)
      .overrideProvider(CalendarConfig).useValue(Object.assign(new CalendarConfig(), { enabled: true, clientId: 'synthetic', clientSecret: 'synthetic', key: randomBytes(32).toString('hex'), redisUrl: process.env.CALENDAR_TEST_REDIS_URL, webhookUrl: '' }))
      .overrideProvider(AI_CONFIG).useValue(readAiConfig({ NODE_ENV: 'test', AI_PROVIDER: 'fake' })).compile();
    app = module.createNestApplication({ logger: { log: v => logs.push(String(v)), warn: (...v: unknown[]) => logs.push(v.join(' ')), error: (...v: unknown[]) => logs.push(v.join(' ')), debug: v => logs.push(String(v)), verbose: v => logs.push(String(v)) } });
    runtime = configureApp(app, auth); await app.init();
    store = app.get(ZaloBotStore); processor = app.get(ZaloBotProcessor);
    jest.spyOn(app.get(AiGateway), 'stream').mockImplementation(((input: AiRequest) => { aiRequests.push(input); return script(input); }) as never);
    for (const name of ['log', 'warn', 'error', 'info', 'debug'] as const) spies.push(jest.spyOn(console, name).mockImplementation((...v: unknown[]) => { logs.push(v.join(' ')); }));
  });
  beforeEach(async () => {
    Object.assign(config, enabled); names = ['Bot Lịch Lens']; webhook = false; polls = []; script = calls(meeting); delivery = []; sent.length = aiRequests.length = 0; await runtime.authRateLimitStore.resetAll();
    for (const collection of [store.links, store.tickets, store.events, store.payloads, store.drafts, store.limits, store.usage]) await (collection as any).deleteMany({});
  });
  afterEach(async () => { await worker?.stop(); worker = undefined; });
  afterAll(async () => { spies.forEach(spy => spy.mockRestore()); jest.restoreAllMocks(); delete process.env.CHAT_PRIVATE_DATA_PROVIDERS; delete process.env.LENS_CHAT_ENABLED; await app?.close(); await mongo?.stop(); });

  it('rejects a missing or wrong secret before reading the body and limits body size', async () => {
    await hook(update('z1', 'hi'), null).expect(403); await hook(update('z1', 'hi'), 'wrong').expect(403);
    await request(server()).post('/v1/integrations/zalo/webhook').set('Content-Type', 'application/json').send('{broken').expect(403);
    await hook(update('z1', 'x'.repeat(40_000))).expect(413);
    expect(await store.events.countDocuments()).toBe(0);
  });
  it('accepts and ignores test, group, bot, stale and malformed updates', async () => {
    for (const body of [{}, { event_name: 'message.text.received' }, update('z1', 'hi', { type: 'CHANNEL' }), update('z1', 'hi', { type: undefined, event: 'other.event' }),
      update('z1', 'hi', { date: Date.now() - 4 * 86400000 }), { ...update('z1', 'hi'), message: { ...update('z1', 'hi').message, from: { id: { $ne: '' } } } },
      { ...update('z1', 'hi'), message: { ...update('z1', 'hi').message, from: { id: 'z1', is_bot: true } } }]) await hook(body).expect(200);
    await drain(); expect(await store.events.countDocuments()).toBe(0); expect(sent).toEqual([]);
  });
  it('reads a message time in seconds or milliseconds', async () => {
    const seconds = Math.floor(Date.now() / 1000);
    await hook(update('z1', 'hi', { date: seconds })).expect(200); expect(await store.events.countDocuments()).toBe(1);
    await hook(update('z1', 'hi', { date: seconds - 4 * 86400 })).expect(200); expect(await store.events.countDocuments()).toBe(1);
  });
  it('is fully off when disabled or partly configured, while unlinking still works', async () => {
    const who = await account(), zaloId = await link(who);
    for (const change of [{ enabled: false }, { token: '' }, { webhookSecret: 'short' }, { botUrl: 'http://plain.invalid' }]) {
      Object.assign(config, enabled, change);
      await hook(update(zaloId, SENTENCE)).expect(404);
      expect((await api(who, 'get', 'status').expect(200)).body).toMatchObject({ available: false, botUrl: null });
      expect((await api(who, 'post', 'link').send({ ticket: 'a'.repeat(32), consent: true, disclosureVersion: 2 }).expect(503)).body).toEqual({ code: 'ZALO_DISABLED' });
    }
    await api(who, 'delete', 'link').expect(204); expect(await store.links.countDocuments()).toBe(0);
  });
  it('sends a one-time link and connects only after consent in the app', async () => {
    await request(server()).get('/v1/zalo-bot/status').expect(401); await request(server()).post('/v1/zalo-bot/link').send({}).expect(401);
    const who = await account(), first = await ticketFor('z-a'), ticket = await ticketFor('z-a');
    expect(ticket).toMatch(/^[a-f0-9]{32}$/); expect(await store.tickets.countDocuments()).toBe(1); expect(JSON.stringify(await store.tickets.find().toArray())).not.toContain(ticket);
    for (const body of [{}, { consent: false, disclosureVersion: 2 }, { consent: true, disclosureVersion: 1 }]) expect((await api(who, 'post', 'link').send({ ticket, ...body }).expect(400)).body.code).toBe('ZALO_CONSENT_REQUIRED');
    for (const bad of [first, 'nope', { $ne: '' }, undefined]) expect((await api(who, 'post', 'link').send({ ticket: bad, ...accept }).expect(404)).body.code).toBe('ZALO_LINK_EXPIRED');
    expect((await api(who, 'post', 'link/preview').send({ ticket }).expect(200)).body).toEqual({ displayName: 'Synthetic Name' }); expect(await store.links.countDocuments()).toBe(0);
    await api(who, 'post', 'link').send({ ticket, ...accept }).expect(204); await drain(); expect(sent.at(-1)).toEqual({ chatId: 'chat-z-a', text: REPLY.linked('z***@example.invalid') });
    expect((await api(who, 'get', 'status').expect(200)).body).toMatchObject({ available: true, botUrl: BOT_URL, link: { displayName: 'Synthetic Name' }, pendingDrafts: 0 });
    const late = await account(); expect((await api(late, 'post', 'link').send({ ticket, ...accept }).expect(404)).body.code).toBe('ZALO_LINK_EXPIRED');
    const extra = await ticketFor('z-b'); expect((await api(who, 'post', 'link/preview').send({ ticket: extra }).expect(409)).body.code).toBe('ZALO_ALREADY_LINKED');
  });
  it('refuses an expired link and stops guessing', async () => {
    const who = await account(), ticket = await ticketFor('z-a'); await store.tickets.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    await api(who, 'post', 'link').send({ ticket, ...accept }).expect(404); await store.limits.updateMany({ _id: /^ticket:/ }, { $set: { count: 30 } });
    const next = await ticketFor('z-a'); expect((await api(who, 'post', 'link').send({ ticket: next, ...accept }).expect(429)).body.code).toBe('ZALO_RATE_LIMITED'); expect(await store.links.countDocuments()).toBe(0);
  });
  it('keeps links one-to-one when two accounts use one link or one account uses two', async () => {
    const [a, b] = [await account(), await account()], ticket = await ticketFor('z-a');
    const race = await Promise.all([a, b].map(who => api(who, 'post', 'link').send({ ticket, ...accept }))); expect(race.map(item => item.status).sort()).toEqual([204, 404]); await drain();
    const c = await account(), two = [await ticketFor('z-c'), await ticketFor('z-d')];
    const second = await Promise.all(two.map(item => api(c, 'post', 'link').send({ ticket: item, ...accept }))); expect(second.map(item => item.status).sort()).toEqual([204, 409]);
    expect(await store.links.countDocuments()).toBe(2);
    // A link that was still open when the Zalo account got connected elsewhere.
    const row = (await store.links.findOne({ zaloId: 'z-a' }))!; await store.tickets.insertOne({ _id: 'z-a', ticketHash: config.ticketHash('f'.repeat(32)), displayName: null, sealed: '', expiresAt: new Date(Date.now() + 60_000) });
    const other = await account(); expect((await api(other, 'post', 'link').send({ ticket: 'f'.repeat(32), ...accept }).expect(409)).body.code).toBe('ZALO_ACCOUNT_TAKEN');
    await expect(store.links.insertOne({ ...row, zaloId: 'z-other' })).rejects.toMatchObject({ code: 11000 }); await expect(store.links.insertOne({ ...row, _id: 'someone-else' })).rejects.toMatchObject({ code: 11000 });
  });
  it('serves a page that opens the app and runs only its own script', async () => {
    const page = await request(server()).get('/v1/public/zalo-link').expect(200), script = /<script>([\s\S]*)<\/script>/.exec(page.text)![1];
    expect(page.headers['content-security-policy']).toContain(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`); expect(page.text).toContain('githotlens://zalo-link?t=');
  });
  it('turns a message into a reviewable draft through the shared chat path and keeps no text', async () => {
    const who = await account(), zaloId = await link(who); script = calls({ ...meeting, location: 'phòng B2' });
    const [reply] = await say(zaloId, `${SENTENCE} tại phòng B2`);
    expect(reply).toContain(PRIVATE_TEXT); expect(reply).toContain(`15/01/${YEAR}`); expect(reply).toContain('09:00–10:00'); expect(reply).toContain('B2'); expect(reply).toContain('Trả lời OK để lưu qua app Lens'); expect((await api(who, 'get', 'drafts').expect(200)).body.items).toEqual([]); expect((await api(who, 'get', 'status').expect(200)).body.pendingDrafts).toBe(0);
    expect(await say(zaloId, 'Đúng rồi')).toEqual([expect.stringContaining('Mở Lens để lưu vào lịch máy')]);
    expect(aiRequests).toHaveLength(1); expect(aiRequests[0]).toMatchObject({ ownerId: (await store.links.findOne({}))!._id }); expect(aiRequests[0].tools?.[0].name).toBe('propose_calendar_draft');
    expect(aiRequests[0].consentedProviders ?? []).toEqual([]);
    const { items } = (await api(who, 'get', 'drafts').expect(200)).body;
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ approved: true, draft: { title: PRIVATE_TEXT, date: DATE, start: '09:00', end: '10:00' } }); expect(JSON.stringify(items)).not.toContain('ask');
    expect(await store.payloads.countDocuments()).toBe(0); expect(JSON.stringify(await store.events.find().toArray())).not.toMatch(/bí mật|z-/);
    expect(await store.connection.db!.collection('calendar_jobs').countDocuments()).toBe(0);
    const other = await account(); expect((await api(other, 'get', 'drafts').expect(200)).body.items).toEqual([]);
    await api(other, 'delete', `drafts/${items[0].id}`).expect(204); expect(await store.drafts.countDocuments()).toBe(1);
    await api(who, 'delete', `drafts/${items[0].id}`).expect(204); await api(who, 'delete', `drafts/${items[0].id}`).expect(204); expect(await store.drafts.countDocuments()).toBe(0);
  });
  describe('draft notifications', () => {
    const push = () => app.get(ZaloDraftPushDispatcher), fcm = () => jest.spyOn(app.get<any>(PUSH_DELIVERY), 'sendZaloDraft') as any;
    const device = async (who: any, enabled = true) => {
      const users = store.connection.db!.collection('users'), user = (await users.findOne({ normalizedEmail: who.user.email }))!;
      const session = (await store.connection.db!.collection('auth_sessions').findOne({ userId: user._id })) ?? (await store.connection.db!.collection('authsessions').findOne({ $or: [{ userId: user._id }, { userId: String(user._id) }] }));
      await users.updateOne({ _id: user._id }, { $set: { pushEnabled: enabled, pushDevices: [{ installationId: randomUUID(), token: `synthetic-${randomUUID()}`, sessionId: String(session!._id), updatedAt: new Date() }] } });
    };
    beforeEach(() => { process.env.FCM_ENABLED = 'true'; jest.spyOn(app.get<any>(PUSH_DELIVERY), 'prepare').mockImplementation(() => undefined); });
    afterEach(() => { delete process.env.FCM_ENABLED; });
    it('announces one message once, without event text, and keeps the outbox out of the API', async () => {
      const send = fcm().mockResolvedValue('sent'), who = await account(), zaloId = await link(who); await device(who); script = calls(meeting, { ...meeting, start: '13:00', end: '14:00' });
      await say(zaloId, `${SENTENCE} và 13h đến 14h`); await push().drain(); expect(send).not.toHaveBeenCalled(); await say(zaloId, 'ok'); await Promise.all([push().drain(), push().drain()]); await push().drain();
      expect(send).toHaveBeenCalledTimes(1); const [, draftId, count, confirmed] = send.mock.calls[0]; expect(count).toBe(2); expect(confirmed).toBe(true); expect(await store.drafts.countDocuments({ _id: draftId })).toBe(1); expect(JSON.stringify(send.mock.calls)).not.toContain('bí mật');
      const body = (await api(who, 'get', 'drafts').expect(200)).body; expect(body.items).toHaveLength(2); expect(JSON.stringify(body)).not.toContain('push'); send.mockRestore();
    });
    it('retries a temporary failure at most three times and respects the opt-in', async () => {
      const send = fcm().mockRejectedValue(new Error('fcm down')), who = await account(), zaloId = await link(who); await device(who); await agree(zaloId, SENTENCE);
      for (let i = 0; i < 5; i++) { await push().drain(); await store.drafts.updateMany({ 'push.state': 'retry' }, { $set: { 'push.nextAt': new Date(0) } }); }
      expect(send).toHaveBeenCalledTimes(3); expect((await store.drafts.findOne({}))!.push!.state).toBe('failed');
      send.mockReset().mockResolvedValue('sent'); await device(who, false); await agree(zaloId, SENTENCE); await push().drain(); expect(send).not.toHaveBeenCalled(); send.mockRestore();
    });
    it('never sends late, after deletion, after unlinking, or for drafts made while push was off', async () => {
      const send = fcm().mockResolvedValue('sent'), who = await account(), zaloId = await link(who); await device(who);
      process.env.FCM_ENABLED = 'false'; await agree(zaloId, SENTENCE); await push().drain(); process.env.FCM_ENABLED = 'true'; await push().drain();
      await agree(zaloId, SENTENCE); await store.drafts.updateMany({ 'push.state': 'pending' }, { $set: { createdAt: new Date(Date.now() - 16 * 60_000) } }); await push().drain();
      await agree(zaloId, SENTENCE); const pending = (await store.drafts.findOne({ 'push.state': 'pending', createdAt: { $gt: new Date(Date.now() - 60_000) } }))!; await api(who, 'delete', `drafts/${pending._id}`).expect(204); await push().drain();
      await agree(zaloId, SENTENCE); await api(who, 'delete', 'link').expect(204); await push().drain(); expect(send).not.toHaveBeenCalled(); send.mockRestore();
    });
    it('lists announced drafts in the bell until they are gone, for their owner only', async () => {
      const who = await account(), other = await account(), zaloId = await link(who), bell = (from: any, path = '', method: 'get' | 'post' = 'get') => (request(app.getHttpServer()) as any)[method](`/v1/notifications/inbox${path}`).auth(from.accessToken, { type: 'bearer' });
      await say(zaloId, SENTENCE); expect((await bell(who).expect(200)).body.zalo).toEqual([]);
      await say(zaloId, 'ok'); const body = (await bell(who).expect(200)).body, [item] = body.zalo; expect(body).toMatchObject({ unread: 0, items: [] }); expect(body.zalo).toHaveLength(1);
      expect(item).toEqual({ draftId: expect.stringMatching(/^[a-f0-9]{32}$/), count: 1, confirmed: true, read: false, createdAt: expect.any(String) });
      expect((await bell(other).expect(200)).body.zalo).toEqual([]); await bell(other, `/zalo/${item.draftId}/read`, 'post').expect(404); await bell(who, '/zalo/nope/read', 'post').expect(400);
      await bell(who, `/zalo/${item.draftId}/read`, 'post').expect(201); await bell(who, `/zalo/${item.draftId}/read`, 'post').expect(201); expect((await bell(who)).body.zalo[0].read).toBe(true);
      expect((await bell(who, `?before=${'f'.repeat(24)}`).expect(200)).body).not.toHaveProperty('zalo');
      await api(who, 'delete', `drafts/${item.draftId}`).expect(204); expect((await bell(who)).body.zalo).toEqual([]); await bell(who, `/zalo/${item.draftId}/read`, 'post').expect(404);
    });
    it('announces an unanswered schedule only when the wait is over', async () => {
      const send = fcm().mockResolvedValue('sent'), who = await account(), zaloId = await link(who); await device(who); await say(zaloId, SENTENCE); await push().drain(); expect(send).not.toHaveBeenCalled();
      await store.drafts.updateMany({}, { $set: { createdAt: new Date(Date.now() - 31 * 60_000), 'ask.until': new Date(Date.now() - 60_000) } }); await push().drain(); await push().drain();
      expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0][3]).toBe(false); expect((await api(who, 'get', 'drafts')).body.items).toHaveLength(1); expect((await api(who, 'get', 'drafts')).body.items[0]).not.toHaveProperty('approved');
      expect(await say(zaloId, 'ok')).toEqual([REPLY.nothingToConfirm]); expect(await store.drafts.countDocuments()).toBe(1); send.mockRestore();
    });
  });
  describe('saving straight to a connected Google Calendar', () => {
    let outcome: string[] = []; const calendar = () => app.get(CalendarService);
    /** The real journal; only the Google side of the worker is played here. */
    beforeEach(() => { outcome = []; jest.spyOn(app.get(CalendarDispatch), 'enqueue').mockImplementation(async id => {
      const job = (await calendar().jobs.findById(id).select('+payload').lean())!, state = outcome.shift() ?? 'done';
      await calendar().jobs.updateOne({ _id: id }, { $set: { state, ...(state === 'done' && job.kind === 'create' ? { result: { ...job.payload, id: job.eventId, etag: 'v1' } } : {}) } }); }); });
    afterEach(async () => { jest.mocked(app.get(CalendarDispatch).enqueue).mockRestore(); await calendar().jobs.deleteMany({}); await calendar().connections.deleteMany({}); });
    const connected = async (change: any = {}) => { const who = await account(), zaloId = await link(who); await calendar().connections.create({ userId: (await store.links.findOne({ zaloId }))!._id, generation: 1, status: 'connected', credentials: 'x', calendarId: 'main', ...change }); return { who, zaloId }; };
    const jobs = (kind: string) => calendar().jobs.find({ kind } as any).select('+payload').lean();
    it('saves only after OK, once and in Vietnam time, and removes it on request', async () => {
      const { who, zaloId } = await connected({ timezone: 'America/New_York' }); script = calls({ ...meeting, location: 'phòng B2' });
      const [asked] = await say(zaloId, `${SENTENCE} tại phòng B2`); expect(asked).toMatch(/09:00–10:00[\s\S]*Địa điểm: phòng B2[\s\S]*Đúng chưa\? Trả lời OK để lưu vào Google Calendar/); expect(await jobs('create')).toEqual([]);
      const yes = update(zaloId, 'Ok nhé!'); sent.length = 0; await hook(yes).expect(200); await hook(yes).expect(200); await drain();
      const [job, ...rest] = await jobs('create'); expect(rest).toEqual([]); expect(job.payload).toMatchObject({ summary: PRIVATE_TEXT, location: 'phòng B2', start: { dateTime: `${DATE}T02:00:00.000Z`, timeZone: 'Asia/Ho_Chi_Minh' }, end: { dateTime: `${DATE}T03:00:00.000Z` } });
      expect(sent.map(item => item.text)).toEqual([expect.stringMatching(/^Đã lưu vào Google Calendar:[\s\S]*trả lời HỦY\.$/)]); expect(await store.drafts.countDocuments()).toBe(0); expect((await api(who, 'get', 'drafts')).body.items).toEqual([]);
      expect(await say(zaloId, 'ok')).toEqual([REPLY.nothingToConfirm]); expect(await jobs('create')).toHaveLength(1);
      expect(await say(zaloId, 'Hủy')).toEqual([REPLY.undone]); expect(await jobs('delete')).toMatchObject([{ eventId: job.eventId, etag: 'v1' }]); expect(await store.links.countDocuments()).toBe(1);
      expect(await say(zaloId, 'HUY')).toEqual([REPLY.nothingToUndo]);
    });
    it('drops a schedule that is not wanted and saves nothing', async () => {
      const { zaloId } = await connected(); await say(zaloId, SENTENCE); expect(await say(zaloId, 'hủy')).toEqual([REPLY.dropped]); expect(await store.drafts.countDocuments() + await store.payloads.countDocuments()).toBe(0); expect(await say(zaloId, 'ok')).toEqual([REPLY.nothingToConfirm]); expect(await jobs('create')).toEqual([]);
    });
    it('replaces a corrected schedule and keeps a different one beside it', async () => {
      const { zaloId } = await connected(); await say(zaloId, SENTENCE);
      script = calls({ ...meeting, start: '13:00', end: '14:00' }); const [fixed] = await say(zaloId, '13h đến 14h chứ không phải 9h'); expect(fixed).toContain('13:00–14:00'); expect(fixed).not.toContain('09:00');
      expect(JSON.stringify(aiRequests[1].messages)).toContain('Đúng chưa?');
      script = says('Vâng.'); expect(await say(zaloId, 'hmm')).toEqual([REPLY.notUnderstood]);
      // An answer to a question is not an OK to save.
      script = says('Ý bạn là 14h phải không?'); await say(zaloId, 'à muộn hơn'); script = says('Vâng.'); expect(await say(zaloId, 'đúng')).toEqual([REPLY.notUnderstood]); expect(await jobs('create')).toEqual([]);
      script = calls({ title: 'Ăn trưa', date: DATE, start: '12:00' }); const [both] = await say(zaloId, `Ăn trưa 12h ngày 15/1/${YEAR}`); expect(both).toContain('2 lịch'); expect(both).toContain('12:00–13:00'); expect(both).toContain('13:00–14:00');
      await store.limits.deleteMany({ _id: /^ai-minute/ });
      // The same event name again, without a word of change, is another event.
      script = calls({ title: 'Ăn trưa', date: `${YEAR}-01-16`, start: '12:00' }); expect((await say(zaloId, `Ăn trưa 12h ngày 16/1/${YEAR}`))[0]).toContain('3 lịch');
      await say(zaloId, 'ok'); expect((await jobs('create')).map(job => job.payload!.start.dateTime).sort()).toEqual([`${DATE}T05:00:00.000Z`, `${DATE}T06:00:00.000Z`, `${YEAR}-01-16T05:00:00.000Z`]);
    });
    it('leaves what cannot be saved in the app, with the reason', async () => {
      const { who, zaloId } = await connected(), items = async () => (await api(who, 'get', 'drafts')).body.items;
      for (const args of [{ title: 'x', date: DATE }, { ...meeting, recurrenceNeedsReview: true }]) { script = calls(args); expect((await agree(zaloId, SENTENCE))[0]).toContain('Còn thiếu thông tin'); }
      expect(await jobs('create')).toEqual([]); script = calls(meeting); outcome = ['failed']; expect((await agree(zaloId, SENTENCE))[0]).toContain('Google Calendar chưa nhận'); expect(await items()).toHaveLength(3);
      await calendar().connections.updateMany({}, { $set: { status: 'quota_paused' } }); expect((await say(zaloId, SENTENCE))[0]).toContain('cần kết nối lại'); expect((await say(zaloId, 'ok'))[0]).toContain('Google Calendar chưa nhận');
      expect(await items()).toHaveLength(4); expect((await items()).some((item: any) => item.approved)).toBe(false);
      await calendar().connections.updateMany({}, { $set: { status: 'disconnected' } }); expect((await agree(zaloId, SENTENCE))[0]).toContain('Mở Lens để lưu vào lịch máy'); expect((await items()).filter((item: any) => item.approved)).toHaveLength(1);
    });
    it('warns about a past time and saves it only because the person confirmed it', async () => {
      const { zaloId } = await connected(); script = calls({ ...meeting, date: '2026-01-02' }); expect((await say(zaloId, SENTENCE))[0]).toMatch(/thời gian này đã qua/); await say(zaloId, 'ok'); expect(await jobs('create')).toHaveLength(1);
    });
    describe('overlap with events already in the calendar', () => {
      const at = (start: string, end: string, change: any = {}) => ({ summary: 'Khám răng', status: 'confirmed', start: { dateTime: `${DATE}T${start}:00+07:00` }, end: { dateTime: `${DATE}T${end}:00+07:00` }, ...change });
      let google: any, items: any[]; const query = () => new URL(`https://x.invalid/${google.mock.calls[0][2]}`).searchParams;
      beforeEach(() => { items = []; jest.spyOn(calendar(), 'access').mockResolvedValue('synthetic'); google = jest.spyOn(calendar().google, 'call').mockImplementation(async () => ({ items })); });
      afterEach(() => { google.mockRestore(); jest.mocked(calendar().access).mockRestore(); });
      it('tells the busy time in the private question without the event name, and still saves on OK', async () => {
        const { zaloId } = await connected(); items = [at('09:30', '10:30'), at('09:45', '11:00', { summary: 'Khác' })];
        const [asked] = await say(zaloId, SENTENCE); expect(asked).toContain('Lưu ý: trùng giờ với lịch đã có, 09:30–10:30 và 1 lịch khác.'); expect(asked).not.toContain('Khám răng'); expect(query().get('fields')).not.toContain('summary'); expect(asked).toContain('Đúng chưa?');
        expect(['timeMin', 'timeMax', 'singleEvents'].map(name => query().get(name))).toEqual([`${DATE}T02:00:00.000Z`, `${DATE}T03:00:00.000Z`, 'true']);
        // The busy time is not sent to the AI with the next message, and not kept in a draft.
        script = says('Vâng.'); await say(zaloId, 'hmm'); expect(JSON.stringify(aiRequests)).not.toMatch(/trùng giờ|09:30/); expect(JSON.stringify(await store.drafts.find().toArray())).not.toMatch(/trùng giờ|09:30/);
        await say(zaloId, 'ok'); expect(await jobs('create')).toHaveLength(1);
      });
      it('ignores events that only touch, are marked free, cancelled, or last all day', async () => {
        const { zaloId } = await connected(); items = [at('08:00', '09:00'), at('10:00', '11:00'), at('09:00', '10:00', { transparency: 'transparent' }), at('09:00', '10:00', { status: 'cancelled' }), { summary: 'Lễ', start: { date: DATE }, end: { date: DATE } }];
        expect((await say(zaloId, SENTENCE))[0]).not.toContain('trùng giờ');
      });
      it('asks as usual when Google fails, and never tells a group about other events', async () => {
        const { zaloId } = await connected(); google.mockRejectedValueOnce(new Error('synthetic outage')); const [asked] = await say(zaloId, SENTENCE); expect(asked).toContain('Đúng chưa?'); expect(asked).not.toContain('trùng giờ');
        google.mockClear(); items = [at('09:30', '10:30')]; const [group] = await say(zaloId, SENTENCE, { type: 'GROUP', chat: 'group-clash' }); expect(group).toContain('mình hiểu là'); expect(group).not.toMatch(/trùng/i); expect(google).not.toHaveBeenCalled();
      });
    });
    it('never calls an unconfirmed event saved and never drafts it too', async () => {
      const { zaloId } = await connected(); outcome = ['unknown']; const [reply] = await agree(zaloId, SENTENCE);
      expect(reply).toContain('Đang lưu vào Google Calendar'); expect(reply).not.toContain('Đã lưu'); expect(await store.drafts.countDocuments()).toBe(0); expect(await say(zaloId, 'hủy lịch')).toEqual([REPLY.notUndone]);
    });
    it('saves the clear part of a message and announces only the rest', async () => {
      const { zaloId } = await connected(); script = calls(meeting, { title: 'Chưa rõ', date: DATE });
      const [reply] = await agree(zaloId, SENTENCE); expect(reply).toMatch(/Đã lưu[\s\S]*Còn thiếu thông tin/); const rows = await store.drafts.find().toArray(); expect(rows).toEqual([expect.objectContaining({ draft: { title: 'Chưa rõ', date: DATE }, push: expect.objectContaining({ count: 1 }) })]); expect(rows[0].ask).toBeUndefined();
    });
    it('saves from a group for the sender, while listed members still review', async () => {
      const { who, zaloId } = await connected(), other = await account(), users = store.connection.db!.collection('users'), group = { type: 'GROUP', chat: 'group-1' }, email = (await request(server()).get('/v1/users/me').auth(other.accessToken, { type: 'bearer' })).body.email;
      await users.updateOne({ normalizedEmail: email }, { $set: { emailVerified: true } }); const shared = async () => (await api(other, 'get', 'drafts')).body.items;
      const [asked] = await say(zaloId, SENTENCE, group); expect(asked).toContain('Synthetic Name, mình hiểu là'); expect((await say(zaloId, `@Bot Lịch Lens ${email}`, group))[0]).toContain('Sau khi bạn OK'); expect(await shared()).toEqual([]);
      expect(await say(zaloId, 'ok', { ...group, chat: 'group-2' })).toEqual([]); const stranger = await link(await account()); expect(await say(stranger, 'ok', group)).toEqual([]); expect(await jobs('create')).toEqual([]);
      const [reply] = await say(zaloId, '@Bot Lịch Lens OK', group); expect(reply).toContain('Đã lưu lịch cho Synthetic Name'); expect(await jobs('create')).toHaveLength(1);
      expect((await api(who, 'get', 'drafts')).body.items).toEqual([]); expect(await shared()).toHaveLength(1); expect((await shared())[0]).not.toHaveProperty('approved');
      expect(await say(zaloId, '@Bot Lịch Lens hủy', group)).toEqual([REPLY.undone]);
    });
  });
  it('processes a redelivered message once, also after unlinking', async () => {
    const who = await account(), zaloId = await link(who), message = update(zaloId, SENTENCE);
    await Promise.all([hook(message).expect(200), hook(message).expect(200)]); await drain(); await hook(message).expect(200); await drain();
    expect(aiRequests).toHaveLength(1); expect(await store.drafts.countDocuments()).toBe(1);
    await api(who, 'delete', 'link').expect(204); sent.length = 0; await hook(message).expect(200); await drain(); expect(sent).toEqual([]);
  });
  it('never stores or sends a stranger\'s text to the AI, and limits replies', async () => {
    const seal = jest.spyOn(config, 'seal');
    for (let i = 0; i < 7; i++) await say('z-stranger', SENTENCE);
    expect(sent.map(item => item.text)).toEqual(Array(ZALO_LIMITS.strangerRepliesPerHour).fill(expect.stringContaining(ZALO_LINK_PAGE))); expect(aiRequests).toEqual([]);
    expect(JSON.stringify(seal.mock.calls)).not.toContain(PRIVATE_TEXT); seal.mockRestore();
  });
  it('explains that images and files belong in the app', async () => {
    const zaloId = await link(await account());
    for (const event of ['image', 'file', 'voice', 'sticker', 'link', 'unsupported']) expect(await say(zaloId, null, { event: `message.${event}.received` })).toEqual([REPLY.media]);
    expect(aiRequests).toEqual([]);
  });
  it('asks one short question, uses the answer, and forgets both', async () => {
    const zaloId = await link(await account()); script = says('Cuộc họp lúc mấy giờ?');
    expect(await say(zaloId, `${PRIVATE_TEXT} ngày 15/1/${YEAR}`)).toEqual(['Cuộc họp lúc mấy giờ?']);
    expect(JSON.stringify(await store.payloads.find().toArray())).not.toContain('bí mật'); expect(await store.payloads.countDocuments()).toBe(1);
    script = calls(meeting); expect((await say(zaloId, 'từ 9h đến 10h'))[0]).toContain('09:00–10:00');
    expect(aiRequests[1].messages.map(m => m.role)).toEqual(['user', 'assistant', 'user']); await say(zaloId, 'hủy'); expect(await store.payloads.countDocuments()).toBe(0);
    script = says('Tôi có thể kể chuyện.'); expect(await say(zaloId, 'kể chuyện đi')).toEqual([REPLY.needDetails]); expect(aiRequests[2].messages).toHaveLength(1);
  });
  it('remembers what was said over a few unclear answers, then starts over', async () => {
    const zaloId = await link(await account()), first = `${PRIVATE_TEXT} 11h`; script = says('Bạn muốn ngày nào?'); await say(zaloId, first);
    script = says('Mỗi ngày từ 24 đến 26 phải không?'); expect(await say(zaloId, 'tôi lộn ngày')).toEqual(['Mỗi ngày từ 24 đến 26 phải không?']);
    script = says('Mình chưa rõ.'); expect(await say(zaloId, 'ừm')).toEqual([REPLY.stillUnclear]); expect(aiRequests[2].messages[0].text).toBe(`${first}\ntôi lộn ngày`);
    script = says('Ngày nào?'); expect(await say(zaloId, 'xem nào')).toEqual([REPLY.needDetails]); expect(await store.payloads.countDocuments()).toBe(0);
    script = says('Bạn muốn ngày nào?'); await say(zaloId, first); script = calls(meeting); expect((await say(zaloId, 'ngày 15/1 nhé'))[0]).toContain('Đúng chưa?');
  });
  it('says when the AI allowance comes back', async () => {
    const zaloId = await link(await account()), at = REPLY.aiUsedUp(new Date('2026-12-24T03:42:00Z')); expect(at).toContain('từ 10:42 ngày 24/12.');
    script = async function* () { throw new AiProviderError('BUDGET_EXCEEDED', 'fake', 'synthetic', 3_600_000); };
    expect(await say(zaloId, SENTENCE)).toEqual([expect.stringMatching(/^Đã hết lượt AI của hôm nay.*từ \d\d:\d\d/)]); expect(await store.drafts.countDocuments()).toBe(0);
  });
  it('retries a temporary provider failure without duplicates, then gives up politely', async () => {
    const zaloId = await link(await account()); let failures = 1;
    script = request => failures-- > 0 ? (async function* () { throw new AiProviderError('UNAVAILABLE', 'fake', 'synthetic'); })() : calls(meeting)(request);
    expect(await say(zaloId, SENTENCE)).toEqual([]); expect(await store.events.countDocuments({ state: 'pending' })).toBe(1);
    await due(); await drain(); expect(await store.drafts.countDocuments()).toBe(1); expect(sent.at(-1)!.text).toContain('Đúng chưa?');
    failures = 99; sent.length = 0; await say(zaloId, SENTENCE); for (let i = 0; i < 3; i++) { await due(); await drain(); }
    expect(sent.map(item => item.text)).toEqual([REPLY.aiFailed]); expect(await store.payloads.countDocuments()).toBe(1); expect(await store.drafts.countDocuments()).toBe(1);
  });
  it('retries only a refused reply and never repeats an uncertain one', async () => {
    const zaloId = await link(await account()); delivery = ['retry', 'sent']; await say(zaloId, SENTENCE); await due(); await drain();
    expect(aiRequests).toHaveLength(1); expect(sent.slice(-2)[0]).toEqual(sent.slice(-1)[0]); expect(await store.drafts.countDocuments()).toBe(1);
    const before = sent.length; delivery = ['unknown']; await say(zaloId, SENTENCE); await due(); await drain(); expect(sent.length).toBe(before + 1);
  });
  it('recovers a message whose worker died mid-run', async () => {
    const zaloId = await link(await account()); await hook(update(zaloId, SENTENCE)).expect(200);
    await store.events.updateMany({ state: 'pending' }, { $set: { lease: 'dead', leaseUntil: new Date(Date.now() + 60_000) } }); await drain(); expect(aiRequests).toHaveLength(0);
    await store.events.updateMany({ state: 'pending' }, { $set: { leaseUntil: new Date(0) } }); await drain(); expect(await store.drafts.countDocuments()).toBe(1);
  });
  it('drops the result when the link is removed while the AI is working', async () => {
    const who = await account(), zaloId = await link(who); sent.length = 0;
    script = async function* (request) { await api(who, 'delete', 'link').expect(204); yield* calls(meeting)(request); };
    await say(zaloId, SENTENCE); expect(await store.drafts.countDocuments()).toBe(0); expect(await store.payloads.countDocuments()).toBe(0); expect(sent).toEqual([]);
  });
  it('unlinks from Zalo and removes drafts', async () => {
    const who = await account(), zaloId = await link(who); await say(zaloId, SENTENCE);
    expect(await say(zaloId, 'Hủy liên kết')).toEqual([REPLY.unlinked]); expect(await store.links.countDocuments() + await store.drafts.countDocuments()).toBe(0);
    await link(who); // Both sides are free again.
  });
  it('removes everything on account deletion and stays silent for locked accounts', async () => {
    const who = await account(), zaloId = await link(who); await say(zaloId, SENTENCE); await hook(update(zaloId, SENTENCE)).expect(200);
    await request(server()).delete('/v1/users/me').auth(who.accessToken, { type: 'bearer' }).send({}).expect(200);
    for (const collection of [store.links, store.tickets, store.payloads, store.drafts]) expect(await (collection as any).countDocuments()).toBe(0);
    expect(await store.events.countDocuments({ $or: [{ state: 'pending' }, { zaloId }] })).toBe(0);
    const locked = await account(), lockedZalo = await link(locked), id = (await store.links.findOne({}))!._id;
    await store.connection.db!.collection('users').updateMany({}, { $set: { status: 'disabled' } }); aiRequests.length = 0;
    expect(id).toBeTruthy(); expect(await say(lockedZalo, SENTENCE)).toEqual([]); expect(aiRequests).toEqual([]);
  });
  it('honours the private-data gate, the chat kill switch, per-user limits and the draft cap', async () => {
    const who = await account(), zaloId = await link(who);
    process.env.CHAT_PRIVATE_DATA_PROVIDERS = ''; expect(await say(zaloId, SENTENCE)).toEqual([REPLY.unavailable]); process.env.CHAT_PRIVATE_DATA_PROVIDERS = 'fake';
    const flag = jest.spyOn(app.get(FeatureFlagsService), 'isEnabled').mockResolvedValue(false); expect(await say(zaloId, SENTENCE)).toEqual([REPLY.unavailable]); flag.mockRestore();
    expect(aiRequests).toEqual([]);
    const id = (await store.links.findOne({}))!._id, now = new Date();
    await store.drafts.insertMany(Array.from({ length: 50 }, (_, i) => ({ _id: `d${i}`, userId: id, draft: { title: 'x', date: DATE }, createdAt: now, expiresAt: new Date(+now + 60_000) })));
    expect(await say(zaloId, SENTENCE)).toEqual([REPLY.tooManyDrafts]); await store.drafts.deleteMany({});
    await store.hit(`ai-day:${id}`, 86400000); await store.limits.updateMany({ _id: /^ai-day/ }, { $set: { count: ZALO_LIMITS.aiPerDay } });
    expect(await say(zaloId, SENTENCE)).toEqual([REPLY.limited]); expect(aiRequests).toEqual([]);
  });
  const inGroup = (zaloId: string, text: string | null, over: any = {}) => say(zaloId, text, { type: 'GROUP', chat: 'group-1', ...over });
  it('drafts from a group only into the sender\'s Lens and answers briefly', async () => {
    const who = await account(), other = await account(), zaloId = await link(who); await link(other);
    const [reply] = await inGroup(zaloId, `@bot lich LENS ${SENTENCE}`);
    expect(reply).toContain(`Synthetic Name, mình hiểu là: ${PRIVATE_TEXT}, 15/01/${YEAR} 09:00–10:00. Đúng thì nhắc tên mình và gửi OK`);
    expect(sent.at(-1)!.chatId).toBe('group-1'); await inGroup(zaloId, 'ok'); expect(aiRequests[0].messages.at(-1)!.text).toBe(SENTENCE);
    expect((await api(who, 'get', 'drafts')).body.items).toHaveLength(1); expect((await api(other, 'get', 'drafts')).body.items).toHaveLength(0);
    await inGroup(zaloId, `/lịch ${SENTENCE}`); expect(aiRequests[1].messages.at(-1)!.text).toBe(SENTENCE);
    expect(await inGroup(zaloId, '@Bot Lịch Lens')).toEqual([REPLY.usage]); expect(await say(zaloId, '/lich')).toEqual([REPLY.usage]);
  });
  it('still works when the bot name is unknown', async () => {
    const zaloId = await link(await account()); names = [];
    expect((await inGroup(zaloId, `@Bot Lịch Lens ${SENTENCE}`))[0]).toContain('mình hiểu là');
  });
  it('never links or unlinks from a group', async () => {
    expect(await inGroup('z-g', 'OK')).toEqual([]); expect(await inGroup('z-g', SENTENCE)).toEqual([REPLY.groupHowToLink]); expect(await store.tickets.countDocuments()).toBe(0);
    await link(await account(), 'z-g'); for (const text of ['HUY', '@Bot Lịch Lens hủy liên kết', 'OK']) expect(await inGroup('z-g', text)).toEqual([]);
    await say('z-g', '/lich huy'); expect(await store.links.countDocuments()).toBe(1);
  });
  describe('sharing by e-mail in a group', () => {
    const users = () => store.connection.db!.collection('users');
    const member = async (verified = true) => { const who = await account(), email = (await request(server()).get('/v1/users/me').auth(who.accessToken, { type: 'bearer' }).expect(200)).body.email as string; if (verified) await users().updateOne({ normalizedEmail: email }, { $set: { emailVerified: true } }); return { who, email }; };
    const items = async (who: any) => (await api(who, 'get', 'drafts').expect(200)).body.items;
    it('gives each listed member an own draft, without telling the group or the AI who has an account', async () => {
      const sender = await member(), listed = await member(), unverified = await member(false), zaloId = await link(sender.who);
      const [reply] = await inGroup(zaloId, `@Bot Lịch Lens ${SENTENCE} ${listed.email.toUpperCase()}, ${unverified.email} ${sender.email} nobody@example.invalid`);
      expect(reply).toContain('Ai dùng Lens bằng email có trong tin sẽ nhận bản nháp.'); expect(await items(listed.who)).toEqual([]); const [answer] = await inGroup(zaloId, 'ok'); expect(reply).not.toContain('@'); expect(JSON.stringify(aiRequests)).not.toContain('example.invalid');
      expect(await items(sender.who)).toHaveLength(1); expect((await items(sender.who))[0]).not.toHaveProperty('sharedBy'); expect(await items(unverified.who)).toEqual([]);
      const [shared] = await items(listed.who); expect(shared).toMatchObject({ sharedBy: 'Synthetic Name', draft: { title: PRIVATE_TEXT } }); expect((await store.drafts.findOne({ _id: shared.id }))!.push).toMatchObject({ state: 'pending', count: 1 });
      expect((await inGroup(zaloId, `${SENTENCE} nobody@example.invalid`))[0]).toBe(reply); expect(await inGroup(zaloId, 'ok')).toEqual([answer]);
      // Each copy belongs to its receiver.
      await api(listed.who, 'delete', `drafts/${shared.id}`).expect(204); expect(await items(sender.who)).toHaveLength(2);
      await api(sender.who, 'delete', 'link').expect(204); expect(await items(sender.who)).toEqual([]);
    });
    it('shares only from groups and stops at the daily and draft limits', async () => {
      const sender = await member(), listed = await member(), zaloId = await link(sender.who), text = `${SENTENCE} ${listed.email}`;
      await agree(zaloId, text); expect(await items(listed.who)).toEqual([]);
      await inGroup(zaloId, text); await inGroup(zaloId, 'ok'); expect(await items(listed.who)).toHaveLength(1);
      await store.limits.updateMany({ _id: /^receive:/ }, { $set: { count: ZALO_LIMITS.receivedPerDay } }); await inGroup(zaloId, text); await inGroup(zaloId, 'ok'); expect(await items(listed.who)).toHaveLength(1);
      await store.limits.deleteMany({ _id: /^receive:/ }); await store.limits.updateMany({ _id: /^share:/ }, { $set: { count: ZALO_LIMITS.sharesPerDay } }); await inGroup(zaloId, text); await inGroup(zaloId, 'ok'); expect(await items(listed.who)).toHaveLength(1);
      expect(await inGroup(zaloId, `@Bot Lịch Lens ${listed.email}`)).toEqual([REPLY.usage]);
    });
  });
  it('keeps follow-up state, account details and private limits out of the group', async () => {
    const who = await account(), zaloId = await link(who); script = says('Mấy giờ bắt đầu?');
    expect(await say(zaloId, `${PRIVATE_TEXT} riêng tư`)).toEqual(['Mấy giờ bắt đầu?']);
    expect(await inGroup(zaloId, 'đá bóng thứ Bảy')).toEqual(['Synthetic Name: Mấy giờ bắt đầu?']);
    expect(aiRequests[1].messages).toHaveLength(1); expect(await store.payloads.countDocuments()).toBe(2);
    script = says('ok'); await inGroup(zaloId, '9h'); expect(JSON.stringify(aiRequests[2].messages)).toContain('đá bóng'); expect(JSON.stringify(aiRequests[2].messages)).not.toContain('riêng tư');
    await say(zaloId, '10h'); expect(JSON.stringify(aiRequests[3].messages)).toContain('riêng tư'); expect(JSON.stringify(aiRequests[3].messages)).not.toContain('đá bóng');
    const id = (await store.links.findOne({}))!._id, now = new Date();
    await store.drafts.insertMany(Array.from({ length: 50 }, (_, i) => ({ _id: `g${i}`, userId: id, draft: { title: 'x', date: DATE }, createdAt: now, expiresAt: new Date(+now + 60_000) })));
    expect(await inGroup(zaloId, SENTENCE)).toEqual([REPLY.groupFailed]);
    await store.drafts.deleteMany({}); await store.payloads.deleteMany({}); script = says('Mấy giờ?'); await inGroup(zaloId, 'họp'); expect(await store.payloads.countDocuments()).toBe(1);
    await api(who, 'delete', 'link').expect(204); expect(await store.payloads.countDocuments()).toBe(0);
  });
  it('limits group hints per person and per group, and replies per group', async () => {
    expect(await inGroup('g-0', SENTENCE)).toEqual([REPLY.groupHowToLink]); expect(await inGroup('g-0', SENTENCE)).toEqual([]);
    for (let i = 1; i < 10; i++) await inGroup(`g-${i}`, SENTENCE);
    expect(sent).toHaveLength(ZALO_LIMITS.groupHintsPerDay); expect(aiRequests).toEqual([]);
    const zaloId = await link(await account()); await store.limits.updateMany({ _id: /^group:/ }, { $set: { count: ZALO_LIMITS.groupRepliesPerDay } });
    expect(await inGroup(zaloId, SENTENCE)).toEqual([]); expect(await store.drafts.countDocuments()).toBe(1);
    expect(await inGroup(zaloId, SENTENCE, { chat: 'group-2' })).toHaveLength(1);
  });
  it('keeps one user in order and deduplicated across private and group chats', async () => {
    const zaloId = await link(await account()); let active = 0, most = 0; sent.length = 0;
    script = async function* (request) { most = Math.max(most, ++active); await new Promise(resolve => setTimeout(resolve, 30)); active--; yield* calls(meeting)(request); };
    const a = update(zaloId, SENTENCE, { id: 'same' }), b = update(zaloId, SENTENCE, { id: 'same', type: 'GROUP', chat: 'group-1' });
    await Promise.all([a, b, a, b].map(body => hook(body).expect(200))); await drain();
    expect(aiRequests).toHaveLength(2); expect(most).toBe(1); expect(await store.drafts.countDocuments()).toBe(2); expect(sent.map(item => item.chatId).sort()).toEqual([`chat-${zaloId}`, 'group-1'].sort());
  });
  it('stops replies on the monthly quota, still drafts, and recovers with one probe', async () => {
    const zaloId = await link(await account()), from = logs.length, before = sent.length; delivery = ['quota'];
    await say(zaloId, SENTENCE); await say(zaloId, SENTENCE); await say(zaloId, SENTENCE);
    expect(sent.length).toBe(before + 1); expect(await store.drafts.countDocuments()).toBe(3); expect(await store.drafts.countDocuments({ 'ask.until': { $gt: new Date() } })).toBe(0); expect(await store.events.countDocuments({ state: 'pending' })).toBe(0);
    expect(logs.slice(from).filter(line => line.includes('ZALO_BOT_QUOTA_PAUSED'))).toHaveLength(1);
    const row = (await store.limits.findOne({ _id: 'quota-pause' }))!; expect(row.count).toBe(2); expect(+row.until!).toBeLessThanOrEqual(Date.now() + 6 * 3600_000 + 60_000);
    await store.limits.updateOne({ _id: 'quota-pause' }, { $set: { until: new Date(0) } }); await say(zaloId, SENTENCE);
    expect(sent.length).toBe(before + 2); expect(logs.at(-1)).toContain('ZALO_BOT_QUOTA_RESUMED skippedReplies=2'); expect(await store.limits.countDocuments({ _id: 'quota-pause' })).toBe(0);
  });
  it('answers a greeting with instructions in Vietnamese and without the AI', async () => {
    const zaloId = await link(await account()), before = aiRequests.length;
    for (const text of ['hi', 'Xin chào!', 'chào bot', '/start']) expect(await say(zaloId, text)).toEqual([REPLY.usage]);
    expect(aiRequests).toHaveLength(before);
  });
  describe('monthly message budget', () => {
    const used = async (sent: number) => { const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10); await store.usage.updateOne({ _id: `d:${day}` }, { $set: { sent, expiresAt: new Date(Date.now() + 1e8) } }, { upsert: true }); };
    const summary = () => store.usageSummary(config.limits), drafts = async (who: any) => (await api(who, 'get', 'drafts')).body.items;
    it('counts sent and unknown messages, groups and accounts without identities', async () => {
      const zaloId = await link(await account()); await store.usage.deleteMany({}); delivery = ['sent', 'unknown', 'rejected', 'retry']; for (let i = 0; i < 4; i++) await say(zaloId, '/lich'); await due(); await drain(); await inGroup(zaloId, SENTENCE);
      const value = await summary(); expect(value).toMatchObject({ level: 'normal', limit: 3000, users: 1, userLimit: 50, groups: 1, groupLimit: 3, retryAt: null }); expect(value.sent).toBeGreaterThanOrEqual(3); expect(value.days).toEqual([{ date: expect.any(String), sent: value.sent, skipped: 0 }]);
      expect(JSON.stringify(await store.usage.find().toArray())).not.toMatch(/group-1|z-|Synthetic/);
      expect([zaloLevel(2399, 3000, false), zaloLevel(2400, 3000, false), zaloLevel(2850, 3000, false), zaloLevel(0, 3000, true)]).toEqual(['normal', 'saving', 'critical', 'exhausted']);
    });
    it('drops only hints from 80 percent and logs once when it gets there', async () => {
      const zaloId = await link(await account()); await used(2399); const from = logs.length; expect(await say(zaloId, SENTENCE)).toEqual([expect.stringContaining('Đúng chưa?')]);
      expect(logs.slice(from).filter(line => line.includes('ZALO_BOT_QUOTA_LOW sent=2400 limit=3000'))).toHaveLength(1);
      expect(await inGroup(zaloId, '@Bot Lịch Lens')).toEqual([]); expect(await inGroup('z-new', SENTENCE)).toEqual([]); expect(await say(zaloId, 'ok')).toHaveLength(1); expect((await say('z-other', 'hi'))[0]).toContain(ZALO_LINK_PAGE);
    });
    it('sends new schedules to the app from 95 percent, still finishing what waits for OK', async () => {
      const who = await account(), zaloId = await link(who); await say(zaloId, SENTENCE); await used(2900); expect(await say(zaloId, 'ok')).toEqual([expect.stringContaining('Mở Lens')]); expect(await drafts(who)).toHaveLength(1);
      script = calls({ ...meeting, title: 'Khác' }); expect(await say(zaloId, SENTENCE)).toEqual([REPLY.toApp]); expect(await say(zaloId, SENTENCE)).toEqual([]); expect(await drafts(who)).toHaveLength(3);
      expect(await store.drafts.countDocuments({ 'push.state': 'pending', ask: { $exists: false } })).toBe(3);
    });
    it('releases a question nobody could see, tells the app, and can be retried early', async () => {
      const who = await account(), zaloId = await link(who); delivery = ['quota']; await say(zaloId, SENTENCE); expect(await drafts(who)).toHaveLength(1); expect((await summary()).level).toBe('exhausted'); expect((await summary()).skipped).toBe(1);
      expect((await api(who, 'get', 'status')).body.repliesPaused).toBe(true); await store.retryReplies(); expect((await api(who, 'get', 'status')).body).not.toHaveProperty('repliesPaused'); expect(await say(zaloId, SENTENCE)).toEqual([expect.stringContaining('Đúng chưa?')]);
    });
    it('is visible to admins and retried only by operators, with an audit entry', async () => {
      const users = store.connection.db!.collection('users'), admin = async (role: string) => { const who = await account(); await users.updateOne({ normalizedEmail: who.user.email }, { $set: { roles: ['user', role] } }); return who; };
      const viewer = await admin('viewer'), operator = await admin('operator'), call = (who: any, reason = 'Đã nâng gói') => request(server()).post('/v1/admin/zalo/retry').auth(who.accessToken, { type: 'bearer' }).send({ reason });
      expect((await call(operator).expect(409)).body.code).toBe('ZALO_NOT_PAUSED'); await store.pauseReplies(); await call(viewer).expect(403); await call(operator, 'x').expect(400);
      const { zalo } = (await request(server()).get('/v1/admin/status').auth(viewer.accessToken, { type: 'bearer' }).expect(200)).body.rateLimits; expect(zalo).toMatchObject({ configured: true, ok: true, level: 'exhausted', limit: 3000 }); expect(zalo.retryAt).toBeTruthy();
      await call(operator).expect(200); expect(await store.repliesPaused()).toBe(false); expect(await store.connection.db!.collection('admin_audit').countDocuments({ action: 'zalo.retry' }) + await store.connection.db!.collection('admin_audits').countDocuments({ action: 'zalo.retry' })).toBe(1);
    });
  });
  describe('polling', () => {
    const poller = () => { const value = app.get(ZaloBotPoller) as any; value.nextAt = 0; return value as ZaloBotPoller; };
    const turn = async () => { const value = poller(); await value.dispatch(); await value.idle(); return value.state; };
    beforeEach(() => { Object.assign(config, { mode: 'polling' }); (app.get(ZaloBotPoller) as any).state = null; });
    it('feeds updates into the same path and closes the webhook route', async () => {
      const message = update('z-p', 'hi');
      polls = [{ state: 'updates', updates: [message, message] }, { state: 'empty' }]; expect(await turn()).toBe('RUNNING'); expect(await turn()).toBe('RUNNING'); await drain();
      expect(sent).toHaveLength(1); expect(sent[0].text).toContain(ZALO_LINK_PAGE); await hook(update('z-p', 'OK')).expect(404);
    });
    it('reports a registered webhook, a rejected token and a second poller without polling', async () => {
      const poll = jest.spyOn(transport, 'poll');
      webhook = true; expect(await turn()).toBe('WEBHOOK_SET'); expect(poll).not.toHaveBeenCalled(); webhook = null;
      polls = [{ state: 'token-rejected' }]; expect(await turn()).toBe('TOKEN_REJECTED'); polls = [{ state: 'failed' }]; expect(await turn()).toBe('FAILED');
      await store.limits.updateOne({ _id: 'poller' }, { $set: { owner: 'someone-else', until: new Date(Date.now() + 60_000) } }); poll.mockClear();
      expect(await turn()).toBe('ANOTHER_POLLER'); expect(poll).not.toHaveBeenCalled(); poll.mockRestore();
      expect(logs.join('\n')).toContain('ZALO_BOT_POLLING_WEBHOOK_SET');
    });
    it('is refused in production and needs the webhook secret', async () => {
      const before = process.env.NODE_ENV, poll = jest.spyOn(transport, 'poll');
      try { process.env.NODE_ENV = 'production'; expect(config.ready()).toBe(false); await turn(); app.get(ZaloBotPoller).onModuleInit(); app.get(CalendarService).workerTasks.pop(); } finally { process.env.NODE_ENV = before; }
      expect(logs.at(-1)).toBe('ZALO_BOT_POLLING_REFUSED_IN_PRODUCTION'); Object.assign(config, { webhookSecret: '' }); expect(config.ready()).toBe(false); await turn();
      Object.assign(config, enabled, { mode: 'other' }); expect(config.ready()).toBe(false); Object.assign(config, enabled); await turn(); expect(poll).not.toHaveBeenCalled(); poll.mockRestore();
    });
  });
  it('logs only the structure of an update, and only outside production', async () => {
    const zaloId = await link(await account()), body = update(zaloId, `@Bot Lịch Lens ${SENTENCE}`, { type: 'GROUP', chat: 'group-shape' }); (body.message as any).mentions = [{ uid: 'uid-778899', offset: 0 }]; (body.message as any).map = { '778899': 1 };
    await hook(body).expect(200); expect(logs.join()).not.toContain('ZALO_BOT_SHAPE'); Object.assign(config, { debugShape: true }); await hook(body).expect(200);
    const line = logs.find(item => item.includes('ZALO_BOT_SHAPE'))!, parsed = JSON.parse(line.slice(line.indexOf('{')));
    expect(parsed).toMatchObject({ chatType: 'GROUP', startsWithAt: true, linked: true, shape: { event_name: 'string', message: { mentions: [{ uid: 'string', offset: 'number' }], map: { '<key>': 'number' } } } });
    for (const value of [zaloId, 'group-shape', '778899', 'Synthetic', 'nhóm', 'message.text']) expect(line).not.toContain(value);
    const count = logs.length, before = process.env.NODE_ENV; try { process.env.NODE_ENV = 'production'; await hook(body).expect(200); } finally { process.env.NODE_ENV = before; } expect(logs.length).toBe(count);
  });
  it('runs through the real queue and single worker', async () => {
    const zaloId = await link(await account()); await (await app.get(CalendarQuota).connect()).flushdb();
    worker = new CalendarWorkerRuntime(app.get(CalendarService), app.get(CalendarQuota), app.get(CalendarWebhook)); expect(await worker.start()).toBe(true);
    await hook(update(zaloId, SENTENCE)).expect(200);
    for (let i = 0; i < 400 && await store.events.countDocuments({ kind: 'text', state: 'done' }) < 2; i++) await new Promise(resolve => setTimeout(resolve, 25));
    expect(await store.drafts.countDocuments()).toBe(1); expect(sent.at(-1)!.text).toContain('Đúng chưa?');
  });
  it('never logged the token, the secret or message text', () => {
    const all = logs.join('\n'); for (const value of [TOKEN, SECRET, 'bí mật-7731', 'Synthetic Name']) expect(all).not.toContain(value);
  });
});

describe('Zalo bot pure parts', () => {
  const original = globalThis.fetch; afterEach(() => { globalThis.fetch = original; });
  it('maps delivery results without exposing the token', async () => {
    const config = Object.assign(new ZaloBotConfig(), enabled), transport = new ZaloBotTransport(config), urls: string[] = [];
    const answer = (status: number, body: unknown) => { globalThis.fetch = (async (url: any) => { urls.push(String(url)); return new Response(JSON.stringify(body), { status }); }) as typeof fetch; return transport.send('c', 'hi'); };
    expect(await answer(200, { ok: true })).toBe('sent'); expect(await answer(503, {})).toBe('retry'); expect(await answer(429, {})).toBe('quota'); expect(await answer(200, { ok: false, error_code: 429 })).toBe('quota'); expect(await answer(422, {})).toBe('rejected');
    expect(await answer(200, { ok: false, error_code: 410 })).toBe('rejected'); expect(await answer(500, {})).toBe('unknown'); expect(urls[0]).toContain('/sendMessage');
    globalThis.fetch = (async (url: any) => { throw new Error(`failed ${url}`); }) as typeof fetch; expect(await transport.send('c', 'hi')).toBe('unknown');
    config.enabled as boolean; Object.assign(config, { enabled: false }); urls.length = 0; expect(await transport.send('c', 'hi')).toBe('rejected'); expect(urls).toEqual([]);
  });
  it('reads every documented polling result and tolerates a failed name lookup', async () => {
    const transport = new ZaloBotTransport(Object.assign(new ZaloBotConfig(), enabled, { mode: 'polling', botName: '@Bot Tên' })), stop = new AbortController().signal; let body = '';
    const answer = (status: number, value: unknown) => { globalThis.fetch = (async (_url: any, init: any) => { body = init.body; return new Response(JSON.stringify(value), { status }); }) as typeof fetch; };
    const one = { event_name: 'x' };
    for (const [status, value, expected] of [[200, { ok: true, result: one }, { state: 'updates', updates: [one] }], [200, { ok: true, result: [one, one] }, { state: 'updates', updates: [one, one] }], [200, { ok: true, result: [] }, { state: 'empty' }],
      [200, { ok: true }, { state: 'empty' }], [200, { ok: true, result: {} }, { state: 'empty' }], [408, {}, { state: 'empty' }], [200, { ok: false, error_code: 408 }, { state: 'empty' }], [401, {}, { state: 'token-rejected' }], [500, {}, { state: 'failed' }]] as const) {
      answer(status, value); expect(await transport.poll(20, stop)).toEqual(expected);
    }
    expect(JSON.parse(body)).toEqual({ timeout: '20' });
    answer(200, { ok: true, result: { url: 'https://x.invalid' } }); expect(await transport.webhookSet()).toBe(true); answer(200, { ok: true, result: { url: '' } }); expect(await transport.webhookSet()).toBe(false); answer(500, {}); expect(await transport.webhookSet()).toBeNull();
    expect(await transport.names()).toEqual(['Bot Tên']); const fetched = jest.fn(); globalThis.fetch = fetched as never; await transport.names(); expect(fetched).not.toHaveBeenCalled();
    const fresh = new ZaloBotTransport(Object.assign(new ZaloBotConfig(), enabled)); answer(200, { ok: true, result: { account_name: 'bot.abc', display_name: 'Bot Lens' } }); expect(await fresh.names()).toEqual(['Bot Lens', 'bot.abc']);
  });
  it('removes only the bot mention', () => {
    const names = ['Bot Lịch Lens', 'bot.VDKy'];
    for (const [text, expected] of [['@Bot Lịch Lens họp 9h', 'họp 9h'], ['@bot  LICH lens, họp 9h', 'họp 9h'], ['họp @Bot Lịch Lens 9h', 'họp 9h'], ['@bot.vdky họp', 'họp'], ['họp với @Nam và @Bot Lịch Lens', 'họp với @Nam và'],
      ['@Bot Lịch Lensa họp', '@Bot Lịch Lensa họp'], ['@Bot Lan họp', '@Bot Lan họp'], ['gửi a@bot.vdky nhé', 'gửi a@bot.vdky nhé'], ['x@bot.vdky.vn', 'x@bot.vdky.vn'], ['@bot.vdky.vn họp', '@bot.vdky.vn họp'], ['Bot Lịch Lens họp', 'Bot Lịch Lens họp'], ['@Bot Lịch Lens', '']]) expect(stripMention(text, names)).toBe(expected);
    expect(stripMention('@Bot họp', [])).toBe('@Bot họp');
    expect(stripCommand('/Lịch: họp')).toEqual({ text: 'họp', command: true }); expect(stripCommand('/lichsu họp')).toEqual({ text: '/lichsu họp', command: false });
  });
  it('binds sealed content to its row', () => {
    const config = Object.assign(new ZaloBotConfig(), enabled), sealed = config.seal({ text: PRIVATE_TEXT }, 'a');
    expect(sealed).not.toContain(PRIVATE_TEXT); expect(config.open(sealed, 'a')).toEqual({ text: PRIVATE_TEXT }); expect(config.open(sealed, 'b')).toBeNull();
  });
  it('writes short replies for repeats, missing times and masked accounts', () => {
    const now = new Date(), row = (draft: any, warnings?: any) => ({ _id: 'x', userId: 'u', draft, warnings, createdAt: now, expiresAt: now });
    const text = askReply([row({ title: 'Học', date: '2027-01-15', recurrence: { frequency: 'weekly', interval: 1, weekdays: [5, 7] } }), row({ title: 'Nghỉ', date: '2027-01-16', allDay: true }, ['DATE_NOT_IN_SOURCE'])], 'ready'); expect(text).toContain('Thiếu giờ');
    expect(text).toContain('Thứ Sáu 15/01/2027, chưa có giờ'); expect(text).toContain('Lặp: hằng tuần T6, CN, chưa có ngày kết thúc'); expect(text).toContain('cả ngày'); expect(text).toContain('Hãy kiểm tra lại ngày giờ.');
    expect(findEmails('gửi An.B@Example.com, an.b@example.com và x+1@mail.edu.vn.')).toEqual(['an.b@example.com', 'x+1@mail.edu.vn']); expect(withoutEmails('Họp 9h với an@example.com nhé')).toBe('Họp 9h với nhé');
    expect(maskEmail('someone@example.invalid')).toBe('s***@example.invalid');
    expect(cleanDraft({ title: 'x', date: '2027-02-30' })).toBeNull(); expect(cleanDraft({ title: 'x', date: '2027-02-01', start: '25:00', destination: 'google', junk: 1 })).toEqual({ title: 'x', date: '2027-02-01' });
  });
});
