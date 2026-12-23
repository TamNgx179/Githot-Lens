import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { DynamicModule, INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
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
import { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../src/features/calendar/calendar.worker.js';
import { CalendarWebhook } from '../src/features/calendar/calendar.webhook.js';
import { FeatureIntegrationModule } from '../src/feature-integration.module.js';
import { FeatureFlagsService } from '../src/features/feature-flags/services/feature-flags.service.js';
import { ZaloBotConfig } from '../src/features/zalo-bot/zalo-bot.config.js';
import { cleanDraft, ZaloBotProcessor, ZALO_LIMITS } from '../src/features/zalo-bot/zalo-bot.processor.js';
import { draftReply, maskEmail, REPLY } from '../src/features/zalo-bot/zalo-bot.replies.js';
import { ZaloBotStore } from '../src/features/zalo-bot/zalo-bot.store.js';
import { PUSH_DELIVERY } from '../src/features/notifications/adapters/push-delivery.js';
import { ZaloDraftPushDispatcher } from '../src/features/zalo-bot/zalo-draft-push.dispatcher.js';
import { ZaloBotPoller } from '../src/features/zalo-bot/zalo-bot.poller.js';
import { describeShape, possibleCodes, stripCommand, stripMention, wholeCode } from '../src/features/zalo-bot/zalo-bot.text.js';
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
  const issue = async (who: any) => (await api(who, 'post', 'link-codes').send({ consent: true, disclosureVersion: 1 }).expect(201)).body.code as string;
  const link = async (who: any, zaloId = `z-${randomUUID()}`) => { await say(zaloId, await issue(who)); expect(await say(zaloId, 'OK')).toEqual([REPLY.linked]); return zaloId; };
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
    for (const collection of [store.links, store.codes, store.events, store.payloads, store.drafts, store.limits]) await (collection as any).deleteMany({});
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
      expect((await api(who, 'post', 'link-codes').send({ consent: true, disclosureVersion: 1 }).expect(503)).body).toEqual({ code: 'ZALO_DISABLED' });
    }
    await api(who, 'delete', 'link').expect(204); expect(await store.links.countDocuments()).toBe(0);
  });
  it('requires a session and consent, and stores only a keyed hash of the code', async () => {
    await request(server()).get('/v1/zalo-bot/status').expect(401);
    const who = await account();
    for (const body of [{}, { consent: false, disclosureVersion: 1 }, { consent: true, disclosureVersion: 2 }]) expect((await api(who, 'post', 'link-codes').send(body).expect(400)).body.code).toBe('ZALO_CONSENT_REQUIRED');
    const first = await issue(who), second = await issue(who);
    expect(first).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/); expect(await store.codes.countDocuments()).toBe(1);
    expect(JSON.stringify(await store.codes.find().toArray())).not.toContain(second.replace('-', ''));
    expect(await say('z-old', first)).toEqual([REPLY.wrongCode]); expect((await say('z-new', second.toLowerCase()))[0]).toContain('z***@example.invalid');
  });
  it('links only after OK from the same Zalo account, then refuses more codes', async () => {
    const who = await account(), code = await issue(who);
    expect((await say('z-a', code))[0]).toContain('Chỉ trả lời OK'); expect(await store.links.countDocuments()).toBe(0);
    expect(await say('z-b', 'OK')).toEqual([REPLY.howToLink]); expect(await say('z-b', code)).toEqual([REPLY.wrongCode]);
    expect(await say('z-a', 'ok.')).toEqual([REPLY.linked]);
    expect((await api(who, 'get', 'status').expect(200)).body).toMatchObject({ available: true, botUrl: BOT_URL, link: { displayName: 'Synthetic Name' }, pendingDrafts: 0 });
    expect((await api(who, 'post', 'link-codes').send({ consent: true, disclosureVersion: 1 }).expect(409)).body.code).toBe('ZALO_ALREADY_LINKED');
    expect(await say('z-c', code)).toEqual([REPLY.wrongCode]);
    const other = await account(), otherCode = await issue(other);
    expect(await say('z-a', otherCode)).toEqual([REPLY.alreadyLinked]); expect((await store.links.findOne({ zaloId: 'z-a' }))!._id).not.toBe(other.user?.id);
    expect(await store.links.countDocuments()).toBe(1);
  });
  it('lets the person decline a link request', async () => {
    const code = await issue(await account()); await say('z-a', code);
    expect(await say('z-a', 'HỦY')).toEqual([REPLY.linkCancelled]); expect(await say('z-a', 'OK')).toEqual([REPLY.howToLink]);
  });
  it('gives the same answer for wrong and expired codes and locks after five', async () => {
    const code = await issue(await account()); await store.codes.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect(await say('z-a', code)).toEqual([REPLY.wrongCode]);
    for (let i = 1; i < ZALO_LIMITS.wrongCodesPerHour; i++) expect(await say('z-a', 'ABCD-2345')).toEqual([REPLY.wrongCode]);
    const valid = await issue(await account());
    expect(await say('z-a', valid)).toEqual([REPLY.tooManyCodes]); expect(await say('z-a', valid)).toEqual([]); expect(await store.links.countDocuments()).toBe(0);
  });
  it('keeps links one-to-one when two Zalo accounts or two confirmations race', async () => {
    const code = await issue(await account());
    await Promise.all([hook(update('z-a', code)), hook(update('z-b', code))]); await drain(); await due(); await drain();
    expect(await store.codes.countDocuments({ zaloId: { $exists: true } })).toBe(1);
    const winner = (await store.codes.findOne({ zaloId: { $exists: true } }))!.zaloId!;
    await Promise.all([hook(update(winner, 'OK')), hook(update(winner, 'OK')), hook(update(winner === 'z-a' ? 'z-b' : 'z-a', 'OK'))]);
    await drain(); await due(); await drain();
    expect(await store.links.countDocuments()).toBe(1); expect((await store.links.findOne({}))!.zaloId).toBe(winner);
    // The database itself refuses both duplicates.
    const row = (await store.links.findOne({}))!;
    await expect(store.links.insertOne({ ...row, zaloId: 'z-other' })).rejects.toMatchObject({ code: 11000 });
    await expect(store.links.insertOne({ ...row, _id: 'someone-else' })).rejects.toMatchObject({ code: 11000 });
  });
  it('turns a message into a reviewable draft through the shared chat path and keeps no text', async () => {
    const who = await account(), zaloId = await link(who); script = calls({ ...meeting, location: 'phòng B2' });
    const [reply] = await say(zaloId, `${SENTENCE} tại phòng B2`);
    expect(reply).toContain(PRIVATE_TEXT); expect(reply).toContain(`15/01/${YEAR}`); expect(reply).toContain('09:00–10:00'); expect(reply).toContain('B2'); expect(reply).toContain('Mở Lens để duyệt.');
    expect(aiRequests).toHaveLength(1); expect(aiRequests[0]).toMatchObject({ ownerId: (await store.links.findOne({}))!._id }); expect(aiRequests[0].tools?.[0].name).toBe('propose_calendar_draft');
    expect(aiRequests[0].consentedProviders ?? []).toEqual([]);
    const { items } = (await api(who, 'get', 'drafts').expect(200)).body;
    expect(items).toHaveLength(1); expect(items[0].draft).toMatchObject({ title: PRIVATE_TEXT, date: DATE, start: '09:00', end: '10:00' });
    expect(Date.parse(items[0].expiresAt) - Date.parse(items[0].createdAt)).toBe(7 * 86400000);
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
      await say(zaloId, `${SENTENCE} và 13h đến 14h`); await Promise.all([push().drain(), push().drain()]); await push().drain();
      expect(send).toHaveBeenCalledTimes(1); const [, draftId, count] = send.mock.calls[0]; expect(count).toBe(2); expect(await store.drafts.countDocuments({ _id: draftId })).toBe(1); expect(JSON.stringify(send.mock.calls)).not.toContain('bí mật');
      const body = (await api(who, 'get', 'drafts').expect(200)).body; expect(body.items).toHaveLength(2); expect(JSON.stringify(body)).not.toContain('push'); send.mockRestore();
    });
    it('retries a temporary failure at most three times and respects the opt-in', async () => {
      const send = fcm().mockRejectedValue(new Error('fcm down')), who = await account(), zaloId = await link(who); await device(who); await say(zaloId, SENTENCE);
      for (let i = 0; i < 5; i++) { await push().drain(); await store.drafts.updateMany({ 'push.state': 'retry' }, { $set: { 'push.nextAt': new Date(0) } }); }
      expect(send).toHaveBeenCalledTimes(3); expect((await store.drafts.findOne({}))!.push!.state).toBe('failed');
      send.mockReset().mockResolvedValue('sent'); await device(who, false); await say(zaloId, SENTENCE); await push().drain(); expect(send).not.toHaveBeenCalled(); send.mockRestore();
    });
    it('never sends late, after deletion, after unlinking, or for drafts made while push was off', async () => {
      const send = fcm().mockResolvedValue('sent'), who = await account(), zaloId = await link(who); await device(who);
      process.env.FCM_ENABLED = 'false'; await say(zaloId, SENTENCE); await push().drain(); process.env.FCM_ENABLED = 'true'; await push().drain();
      await say(zaloId, SENTENCE); await store.drafts.updateMany({ 'push.state': 'pending' }, { $set: { createdAt: new Date(Date.now() - 16 * 60_000) } }); await push().drain();
      await say(zaloId, SENTENCE); const pending = (await store.drafts.findOne({ 'push.state': 'pending', createdAt: { $gt: new Date(Date.now() - 60_000) } }))!; await api(who, 'delete', `drafts/${pending._id}`).expect(204); await push().drain();
      await say(zaloId, SENTENCE); await api(who, 'delete', 'link').expect(204); await push().drain(); expect(send).not.toHaveBeenCalled(); send.mockRestore();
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
    for (let i = 0; i < 6; i++) await say('z-stranger', SENTENCE);
    expect(sent.map(item => item.text)).toEqual(Array(3).fill(REPLY.howToLink)); expect(aiRequests).toEqual([]);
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
    expect(aiRequests[1].messages.map(m => m.role)).toEqual(['user', 'assistant', 'user']); expect(await store.payloads.countDocuments()).toBe(0);
    script = says('Tôi có thể kể chuyện.'); expect(await say(zaloId, 'kể chuyện đi')).toEqual([REPLY.needDetails]); expect(aiRequests[2].messages).toHaveLength(1);
  });
  it('retries a temporary provider failure without duplicates, then gives up politely', async () => {
    const zaloId = await link(await account()); let failures = 1;
    script = request => failures-- > 0 ? (async function* () { throw new AiProviderError('UNAVAILABLE', 'fake', 'synthetic'); })() : calls(meeting)(request);
    expect(await say(zaloId, SENTENCE)).toEqual([]); expect(await store.events.countDocuments({ state: 'pending' })).toBe(1);
    await due(); await drain(); expect(await store.drafts.countDocuments()).toBe(1); expect(sent.at(-1)!.text).toContain('Đã tạo 1 bản nháp');
    failures = 99; sent.length = 0; await say(zaloId, SENTENCE); for (let i = 0; i < 3; i++) { await due(); await drain(); }
    expect(sent.map(item => item.text)).toEqual([REPLY.aiFailed]); expect(await store.payloads.countDocuments()).toBe(0); expect(await store.drafts.countDocuments()).toBe(1);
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
    for (const collection of [store.links, store.codes, store.payloads, store.drafts]) expect(await (collection as any).countDocuments()).toBe(0);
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
    expect(reply).toBe(`Đã tạo bản nháp cho Synthetic Name: ${PRIVATE_TEXT}, 15/01/${YEAR} 09:00. Mở Lens để duyệt.`);
    expect(sent.at(-1)!.chatId).toBe('group-1'); expect(aiRequests[0].messages.at(-1)!.text).toBe(SENTENCE);
    expect((await api(who, 'get', 'drafts')).body.items).toHaveLength(1); expect((await api(other, 'get', 'drafts')).body.items).toHaveLength(0);
    await inGroup(zaloId, `/lịch ${SENTENCE}`); expect(aiRequests[1].messages.at(-1)!.text).toBe(SENTENCE);
    expect(await inGroup(zaloId, '@Bot Lịch Lens')).toEqual([REPLY.usage]); expect(await say(zaloId, '/lich')).toEqual([REPLY.usage]);
  });
  it('still works when the bot name is unknown', async () => {
    const zaloId = await link(await account()); names = [];
    expect((await inGroup(zaloId, `@Bot Lịch Lens ${SENTENCE}`))[0]).toContain('Đã tạo bản nháp');
  });
  it('never links from a group and cancels a code shown there', async () => {
    const who = await account(), code = await issue(who);
    expect(await inGroup('z-g', `@Bot Lịch Lens mã đây ${code}`)).toEqual([REPLY.groupCode]); expect(await store.codes.countDocuments()).toBe(0);
    expect(await say('z-thief', code)).toEqual([REPLY.wrongCode]);
    const second = await issue(who); expect((await say('z-g', second))[0]).toContain('Chỉ trả lời OK');
    expect(await inGroup('z-g', 'OK')).toEqual([]); expect(await store.links.countDocuments()).toBe(0);
    expect(await say('z-g', 'OK')).toEqual([REPLY.linked]);
    for (const text of ['HUY', '@Bot Lịch Lens hủy liên kết', 'OK']) expect(await inGroup('z-g', text)).toEqual([]);
    await say('z-g', '/lich huy'); expect(await store.links.countDocuments()).toBe(1);
    // A code is cancelled even when the poster is out of messages, or is linked already.
    const third = await issue(await account()); await store.hit('in:z-g', 600_000); await store.limits.updateMany({ _id: /^in:z-g/ }, { $set: { count: 999 } });
    await inGroup('z-g', third); expect(await store.codes.countDocuments()).toBe(0);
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
    await store.drafts.deleteMany({}); script = says('Mấy giờ?'); await inGroup(zaloId, 'họp'); expect(await store.payloads.countDocuments()).toBe(1);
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
    expect(sent.length).toBe(before + 1); expect(await store.drafts.countDocuments()).toBe(3); expect(await store.events.countDocuments({ state: 'pending' })).toBe(0);
    expect(logs.slice(from).filter(line => line.includes('ZALO_BOT_QUOTA_PAUSED'))).toHaveLength(1);
    const row = (await store.limits.findOne({ _id: 'quota-pause' }))!; expect(row.count).toBe(3); expect(+row.until!).toBeLessThanOrEqual(Date.now() + 6 * 3600_000 + 60_000);
    await store.limits.updateOne({ _id: 'quota-pause' }, { $set: { until: new Date(0) } }); await say(zaloId, SENTENCE);
    expect(sent.length).toBe(before + 2); expect(logs.at(-1)).toContain('ZALO_BOT_QUOTA_RESUMED skippedReplies=3'); expect(await store.limits.countDocuments({ _id: 'quota-pause' })).toBe(0);
  });
  describe('polling', () => {
    const poller = () => { const value = app.get(ZaloBotPoller) as any; value.nextAt = 0; return value as ZaloBotPoller; };
    const turn = async () => { const value = poller(); await value.dispatch(); await value.idle(); return value.state; };
    beforeEach(() => { Object.assign(config, { mode: 'polling' }); (app.get(ZaloBotPoller) as any).state = null; });
    it('feeds updates into the same path and closes the webhook route', async () => {
      const who = await account(), code = await issue(who), message = update('z-p', code);
      polls = [{ state: 'updates', updates: [message, message] }, { state: 'empty' }]; expect(await turn()).toBe('RUNNING'); expect(await turn()).toBe('RUNNING'); await drain();
      expect(sent).toHaveLength(1); expect(sent[0].text).toContain('Chỉ trả lời OK'); await hook(update('z-p', 'OK')).expect(404);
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
    for (let i = 0; i < 400 && !await store.events.countDocuments({ kind: 'text', state: 'done' }); i++) await new Promise(resolve => setTimeout(resolve, 25));
    expect(await store.drafts.countDocuments()).toBe(1); expect(sent.at(-1)!.text).toContain('Đã tạo 1 bản nháp');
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
  it('finds codes anywhere but not ordinary words or numbers', () => {
    expect(possibleCodes('MAI2 abcd-2345, xem')).toContain('ABCD2345'); expect(possibleCodes('họp nhóm 2345-6789 xABCD-2345')).toEqual([]);
    expect(wholeCode('abcd 2345')).toBe('ABCD2345'); expect(wholeCode('ABCD 2345 x')).toBeNull(); expect(describeShape([])).toEqual(['empty']);
  });
  it('binds sealed content to its row', () => {
    const config = Object.assign(new ZaloBotConfig(), enabled), sealed = config.seal({ text: PRIVATE_TEXT }, 'a');
    expect(sealed).not.toContain(PRIVATE_TEXT); expect(config.open(sealed, 'a')).toEqual({ text: PRIVATE_TEXT }); expect(config.open(sealed, 'b')).toBeNull();
  });
  it('writes short replies for repeats, missing times and masked accounts', () => {
    const now = new Date(), row = (draft: any, warnings?: any) => ({ _id: 'x', userId: 'u', draft, warnings, createdAt: now, expiresAt: now });
    const text = draftReply([row({ title: 'Học', date: '2027-01-15', recurrence: { frequency: 'weekly', interval: 1, weekdays: [5, 7] } }), row({ title: 'Nghỉ', date: '2027-01-16', allDay: true }, ['DATE_NOT_IN_SOURCE'])]);
    expect(text).toContain('Thứ Sáu 15/01/2027, chưa có giờ'); expect(text).toContain('Lặp: hằng tuần T6, CN, chưa có ngày kết thúc'); expect(text).toContain('cả ngày'); expect(text).toContain('Hãy kiểm tra lại ngày giờ.');
    expect(maskEmail('someone@example.invalid')).toBe('s***@example.invalid');
    expect(cleanDraft({ title: 'x', date: '2027-02-30' })).toBeNull(); expect(cleanDraft({ title: 'x', date: '2027-02-01', start: '25:00', destination: 'google', junk: 1 })).toEqual({ title: 'x', date: '2027-02-01' });
  });
});
