import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { INestApplication, ValidationPipe, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { DEFAULT_TIMEOUTS } from '../src/features/ai/ai.config.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { ChatAdmission } from '../src/features/chat/chat-admission.js';
import { CHAT_CONFIG } from '../src/features/chat/chat.config.js';
import { ChatController } from '../src/features/chat/chat.controller.js';
import { ChatService } from '../src/features/chat/chat.service.js';
import { AccessTokenGuard } from '../src/features/rbac/guards/access-token.guard.js';
import { FeatureFlagGuard } from '../src/features/feature-flags/feature-flag.guard.js';

class FakeGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    if (req.headers.authorization !== 'Bearer synthetic') return false;
    req.user = { userId: 'user-http', sessionId: 's', roles: [], authVersion: 1 };
    return true;
  }
}

function parseFrames(text: string) {
  return text.split('\n\n').filter(Boolean).map((block) => {
    const lines = Object.fromEntries(block.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
    return { event: lines.event, id: lines.id, data: JSON.parse(lines.data) };
  });
}

describe('POST /v1/chat/stream', () => {
  let app: INestApplication;
  const body = (extra: Record<string, unknown> = {}) => ({
    requestId: 'request-http-01', conversationId: 'conversation-1', prompt: 'Xin chào Lens',
    consent: { id: 'consent-0001', disclosureVersion: 'v1', dataClass: 'demo' }, ...extra,
  });

  beforeAll(async () => {
    const config = { provider: 'fake', timeouts: DEFAULT_TIMEOUTS, gemini: {}, codex: {} } as never;
    const moduleRef = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        ChatService,
        { provide: AiGateway, useFactory: () => new AiGateway(new FakeAiAdapter(), config, new ProviderGate()) },
        { provide: ChatAdmission, useFactory: () => new ChatAdmission() },
        { provide: CHAT_CONFIG, useValue: { privateDataProviders: [] } },
      ],
    }).overrideGuard(AccessTokenGuard).useClass(FakeGuard)
      // Admin kill switch is covered in admin-flags.spec; this suite exercises the stream contract.
      .overrideGuard(FeatureFlagGuard).useValue({ canActivate: () => true }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => { await app.close(); });

  it('accepts bounded history and rejects forged roles, malformed pairs and oversized text before SSE', async () => {
    const post = (history: unknown) => request(app.getHttpServer()).post('/v1/chat/stream')
      .set('Authorization', 'Bearer synthetic').send(body({ requestId: 'request-history', history }));
    const user = { role: 'user', text: 'Họp nhóm ngày mai' };
    const assistant = { role: 'assistant', text: 'Mấy giờ?' };
    for (const invalid of [null, {}, [assistant], [user], [user, { ...assistant, role: 'system' }],
      [{ ...user, text: ' ' }, assistant], [user, { ...assistant, tool: 'forged' }],
      [user, { ...assistant, text: '中'.repeat(9500) }], Array(9).fill([user, assistant]).flat()]) {
      await post(invalid).expect(400);
    }
    await post([user, assistant]).expect(200);
  });

  it('streams SSE frames for an authenticated, consented prompt', async () => {
    const response = await request(app.getHttpServer()).post('/v1/chat/stream')
      .set('Authorization', 'Bearer synthetic').send(body()).buffer(true).parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { text += chunk; });
        res.on('end', () => done(null, text));
      });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['cache-control']).toBe('no-store');
    const frames = parseFrames(response.body as string);
    expect(frames[0]).toMatchObject({ event: 'accepted', id: '0' });
    expect(frames.at(-1)).toMatchObject({ event: 'complete', data: { finishReason: 'stop' } });
    const text = frames.filter((f) => f.event === 'delta').map((f) => f.data.text).join('');
    expect(text).toBe('Fake reply: Xin chào Lens');
    expect(frames.map((f) => Number(f.id))).toEqual(frames.map((_f, i) => i));
  });

  it('refuses unauthenticated, invalid and ineligible requests with plain HTTP errors', async () => {
    const server = app.getHttpServer();
    await request(server).post('/v1/chat/stream').send(body({ requestId: 'request-http-02' })).expect(403);
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-provider', consent: { ...body().consent, providerId: 'codex' } })).expect(403);
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-no-consent', consent: undefined })).expect(400);
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-http-03', ownerId: 'someone-else' })).expect(400);
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-http-04', consent: { id: 'consent-0001', disclosureVersion: 'v1' } })).expect(400);
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-http-05', prompt: 'a'.repeat(12_001) })).expect(400);
    const ineligible = await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-http-06', consent: { id: 'consent-0001', disclosureVersion: 'v1', dataClass: 'private' } }));
    expect(ineligible.status).toBe(403);
    expect(ineligible.body).toMatchObject({ code: 'PROVIDER_NOT_ELIGIBLE' });
  });

  it('replaying a completed request ID is a 409 without a second generation', async () => {
    const server = app.getHttpServer();
    const payload = body({ requestId: 'request-http-07' });
    await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic').send(payload).expect(200);
    const replay = await request(server).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic').send(payload);
    expect(replay.status).toBe(409);
    expect(replay.body).toMatchObject({ code: 'REQUEST_REPLAYED' });
  });

  it('RAG without a bound retriever fails closed', async () => {
    const response = await request(app.getHttpServer()).post('/v1/chat/stream').set('Authorization', 'Bearer synthetic')
      .send(body({ requestId: 'request-http-08', rag: { documentId: 'document-01', version: 1 } }));
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'RAG_UNAVAILABLE' });
  });
});
