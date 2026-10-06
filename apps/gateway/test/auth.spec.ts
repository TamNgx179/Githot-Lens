import 'reflect-metadata';
import { jest, describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { getModelToken } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { configureApp } from '../src/configure-app.js';
import { MailService } from '../src/features/mail/mail.service.js';
import { GoogleOAuthService } from '../src/features/oauth/services/google-oauth.service.js';
import { User } from '../src/features/users/schemas/user.schema.js';
import { AuthSession } from '../src/features/auth/schemas/auth-session.schema.js';
import { EmailVerification } from '../src/features/auth/schemas/email-verification.schema.js';
import { PasswordReset } from '../src/features/auth/schemas/password-reset.schema.js';
import { SessionService, tokenHash } from '../src/features/auth/security/session.service.js';
import { RolesGuard } from '../src/features/rbac/guards/roles.guard.js';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

describe('Auth HTTP + MongoDB transaction thực', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet;
  const emails: { email: string; purpose: string; token: string }[] = [];
  const mail = { sendToken: jest.fn(async (email: string, purpose: string, token: string) => { emails.push({ email, purpose, token }); }) };
  const google = { verifyIdentity: jest.fn<(idToken: string) => Promise<{ subject: string; email: string }>>() };
  const password = 'Synthetic-password-2026!';
  const mobile = (path: string) => request(app.getHttpServer()).post('/v1/auth/' + path).set('X-Lens-Client', 'mobile');
  const web = (path: string) => request(app.getHttpServer()).post('/v1/auth/' + path).set('X-Lens-Client', 'web').set('Origin', 'https://lens.example');
  const me = (token: string) => request(app.getHttpServer()).get('/v1/users/me').auth(token, { type: 'bearer' });
  async function account(email: string) {
    await mobile('register').send({ email, password }).expect(201);
    const token = emails.findLast(message => message.email === email && message.purpose === 'verify-email')!.token;
    await mobile('verify-email').send({ token }).expect(201);
    return (await mobile('login').send({ email, password }).expect(201)).body;
  }
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_auth_test'), jwtSecret: randomBytes(48).toString('base64url'),
      smtpUrl: 'smtp://127.0.0.1:2525', mailFrom: 'test@lens.example', publicAuthUrl: 'https://lens.example/auth-action', webOrigins: ['https://lens.example'] });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(config)
      .overrideProvider(MailService).useValue(mail).overrideProvider(GoogleOAuthService).useValue(google).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app, config); await app.init();
  });
  afterAll(async () => { if (app) await app.close(); if (mongo) await mongo.stop(); });
  beforeEach(() => { google.verifyIdentity.mockReset(); });

  it('register mặc định user, không nhận role; chưa verify không login; token single-use', async () => {
    await mobile('register').send({ email: 'invalid@lens.example', password, roles: ['owner'] }).expect(400);
    await mobile('register').send({ email: 'pending@lens.example', password }).expect(201);
    await mobile('login').send({ email: 'pending@lens.example', password }).expect(401);
    const token = emails.findLast(item => item.email === 'pending@lens.example')!.token;
    await mobile('verify-email').send({ token }).expect(201);
    await mobile('verify-email').send({ token }).expect(400);
    const response = await mobile('login').send({ email: 'pending@lens.example', password }).expect(201);
    expect(response.body.user.roles).toEqual(['user']); expect(response.body.user.passwordHash).toBeUndefined();
    const user = await app.get(getModelToken(User.name)).findOne({ normalizedEmail: 'pending@lens.example' }).select('+passwordHash');
    expect(user.passwordHash).toMatch(/^\$argon2id\$/); expect(user.passwordHash).not.toEqual(password);
    const stored = await app.get(getModelToken(EmailVerification.name)).findOne({ userId: String(user._id) }).select('+tokenHash');
    expect(stored.tokenHash).toBe(tokenHash(token));
  });
  it('đăng ký lại pending không kích hoạt password do người khác đăng ký trước', async () => {
    const email = 'preclaim@lens.example', chosen = 'Owner-chosen-password-2026!';
    await mobile('register').send({ email, password }).expect(201);
    await mobile('register').send({ email, password: chosen }).expect(201);
    const token = emails.findLast(item => item.email === email)!.token;
    await mobile('verify-email').send({ token }).expect(201);
    await mobile('login').send({ email, password }).expect(401);
    await mobile('login').send({ email, password: chosen }).expect(201);
  });
  it('mobile nhận opaque refresh, DB chỉ hash; rotation/reuse revoke cả session', async () => {
    const login = await account('rotation@lens.example'); await me(login.accessToken).expect(200);
    const stored = await app.get(getModelToken(AuthSession.name)).findOne({ userId: login.user.id }).select('+refreshHash');
    expect(stored.refreshHash).toBe(tokenHash(login.refreshToken)); expect(stored.refreshHash).not.toBe(login.refreshToken);
    const next = (await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(201)).body;
    expect(next.refreshToken).not.toBe(login.refreshToken);
    await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
    await mobile('refresh').send({ refreshToken: next.refreshToken }).expect(401);
    await me(next.accessToken).expect(401);
  });
  it('hai refresh đồng thời chỉ một thắng; reuse thu hồi kết quả thắng', async () => {
    const login = await account('race@lens.example');
    const results = await Promise.all([mobile('refresh').send({ refreshToken: login.refreshToken }), mobile('refresh').send({ refreshToken: login.refreshToken })]);
    expect(results.map(item => item.status).sort()).toEqual([201, 401]);
    await me(results.find(item => item.status === 201)!.body.accessToken).expect(401);
  });
  it('đoán sessionId với secret sai không được revoke', async () => {
    const login = await account('guess@lens.example');
    await mobile('refresh').send({ refreshToken: login.refreshToken.split('.')[0] + '.' + randomBytes(32).toString('base64url') }).expect(401);
    await me(login.accessToken).expect(200);
  });
  it('web cookie HttpOnly/Secure/Strict, không raw refresh; chặn origin/cross-client/body', async () => {
    await account('web@lens.example');
    const result = await web('login').send({ email: 'web@lens.example', password }).expect(201);
    const cookie = result.headers['set-cookie'][0];
    expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/v1/auth'); expect(result.body.refreshToken).toBeUndefined();
    await web('refresh').set('Cookie', cookie.split(';')[0]).send({}).expect(201);
    await web('refresh').send({ refreshToken: 'body-token' }).expect(400);
    await request(app.getHttpServer()).post('/v1/auth/login').set('X-Lens-Client', 'web').set('Origin', 'https://evil.example').send({ email: 'web@lens.example', password }).expect(403);
    await mobile('login').set('Origin', 'https://lens.example').send({ email: 'web@lens.example', password }).expect(403);
    const raw = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
    await mobile('refresh').send({ refreshToken: raw }).expect(401);
  });
  it('logout hoạt động cả khi access hết hạn; logout-all revoke các thiết bị', async () => {
    const login = await account('logout@lens.example');
    await mobile('logout').send({ refreshToken: login.refreshToken }).expect(201); await me(login.accessToken).expect(401);
    const a = (await mobile('login').send({ email: 'logout@lens.example', password })).body;
    const b = (await mobile('login').send({ email: 'logout@lens.example', password })).body;
    await mobile('logout-all').auth(a.accessToken, { type: 'bearer' }).send({}).expect(201);
    await me(a.accessToken).expect(401); await me(b.accessToken).expect(401);
  });
  it('forgot generic; reset token hash/expiry/single-use + revoke password/session', async () => {
    const login = await account('reset@lens.example');
    const known = await mobile('forgot-password').send({ email: 'reset@lens.example' }).expect(201);
    const unknown = await mobile('forgot-password').send({ email: 'nobody@lens.example' }).expect(201); expect(known.body).toEqual(unknown.body);
    const token = emails.findLast(item => item.purpose === 'reset-password' && item.email === 'reset@lens.example')!.token;
    const stored = await app.get(getModelToken(PasswordReset.name)).findOne({ tokenHash: tokenHash(token) }).select('+tokenHash'); expect(stored.tokenHash).not.toBe(token);
    const input = { token, newPassword: 'New-synthetic-password-2026!' };
    const outcomes = await Promise.all([mobile('reset-password').send(input), mobile('reset-password').send(input)]);
    expect(outcomes.map(item => item.status).sort()).toEqual([201, 400]);
    await me(login.accessToken).expect(401); await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
    await mobile('login').send({ email: 'reset@lens.example', password }).expect(401);
    await mobile('login').send({ email: 'reset@lens.example', password: input.newPassword }).expect(201);
  });
  it('expired token bị chặn dù TTL chưa xóa; change password sai không thu hồi', async () => {
    const login = await account('change@lens.example');
    await mobile('forgot-password').send({ email: 'change@lens.example' }).expect(201);
    const token = emails.findLast(item => item.email === 'change@lens.example')!.token;
    await app.get(getModelToken(PasswordReset.name)).updateOne({ tokenHash: tokenHash(token) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await mobile('reset-password').send({ token, newPassword: password }).expect(400);
    await mobile('change-password').auth(login.accessToken, { type: 'bearer' }).send({ currentPassword: 'wrong', newPassword: password }).expect(401);
    await me(login.accessToken).expect(200);
    await mobile('change-password').auth(login.accessToken, { type: 'bearer' }).send({ currentPassword: password, newPassword: 'Changed-password-2026!' }).expect(201);
    await me(login.accessToken).expect(401);
  });
  it('Google verifier boundary: user mặc định, sub identity, không tự merge email', async () => {
    google.verifyIdentity.mockResolvedValue({ subject: 'synthetic-google-sub', email: 'google@lens.example' });
    const first = (await mobile('google').send({ idToken: 'synthetic-id-token' }).expect(201)).body;
    const again = (await mobile('google').send({ idToken: 'synthetic-id-token' }).expect(201)).body;
    expect(first.user.id).toBe(again.user.id); expect(first.user.roles).toEqual(['user']);
    google.verifyIdentity.mockResolvedValue({ subject: 'different-sub', email: 'google@lens.example' });
    await mobile('google').send({ idToken: 'synthetic-id-token' }).expect(409);
    google.verifyIdentity.mockRejectedValue(new Error('Provider unavailable'));
    await mobile('google').send({ idToken: 'synthetic-id-token' }).expect(500);
  });
  it('SMTP fail không trả token hoặc làm lộ account qua status', async () => {
    mail.sendToken.mockRejectedValueOnce(new Error('SMTP unavailable'));
    const response = await mobile('register').send({ email: 'mailfail@lens.example', password }).expect(201);
    expect(response.body).toEqual((await mobile('forgot-password').send({ email: 'unknown@lens.example' })).body);
    expect(response.body.token).toBeUndefined();
    await mobile('resend-verification').send({ email: 'mailfail@lens.example' }).expect(201);
  });
  it('DB roles/status kiểm mỗi request; disabled user và token giả bị chặn', async () => {
    const login = await account('disabled@lens.example');
    await app.get(getModelToken(User.name)).updateOne({ _id: login.user.id }, { $set: { status: 'disabled' } });
    await me(login.accessToken).expect(401); await me('fake.jwt.token').expect(401);
    await request(app.getHttpServer()).get('/v1/users/me').expect(401);
  });
  it('RolesGuard fail closed với role không đủ', () => {
    const reflector = { getAllAndOverride: () => ['owner'] } as unknown as Reflector;
    const context = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ user: { roles: ['user'] } }) }) } as any;
    expect(() => new RolesGuard(reflector).canActivate(context)).toThrow();
  });
  it('JWT đúng chữ ký nhưng hết hạn/sai issuer/audience/type vẫn bị chặn', async () => {
    const login = await account('claims@lens.example');
    const jwt = app.get(JwtService);
    const payload = { sub: login.user.id, sid: login.refreshToken.split('.')[0], av: 0, typ: 'access' };
    await me(await jwt.signAsync(payload, { expiresIn: -1 })).expect(401);
    await me(await jwt.signAsync(payload, { issuer: 'other-issuer' })).expect(401);
    await me(await jwt.signAsync(payload, { audience: 'other-api' })).expect(401);
    await me(await jwt.signAsync({ ...payload, typ: 'refresh' })).expect(401);
  });
  it('session hết hạn bị chặn trực tiếp, không chờ TTL xóa document', async () => {
    const login = await account('session-expiry@lens.example');
    await app.get(getModelToken(AuthSession.name)).updateMany({ userId: login.user.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await me(login.accessToken).expect(401); await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
  });
  it('xóa tài khoản cần re-auth, cleanup mọi collection auth và chặn token cũ', async () => {
    const login = await account('delete@lens.example');
    const remove = () => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' });
    await remove().send({}).expect(400); await remove().send({ currentPassword: 'wrong' }).expect(401);
    await me(login.accessToken).expect(200);
    await remove().send({ currentPassword: password }).expect(200);
    await me(login.accessToken).expect(401); await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
    expect(await app.get(getModelToken(User.name)).findById(login.user.id)).toBeNull();
    for (const name of [AuthSession.name, EmailVerification.name, PasswordReset.name]) expect(await app.get(getModelToken(name)).countDocuments({ userId: login.user.id })).toBe(0);
  });
  it('login đã kiểm password cũ không thể tạo session sau authVersion đổi', async () => {
    const login = await account('fence@lens.example');
    await app.get(getModelToken(User.name)).updateOne({ _id: login.user.id }, { $inc: { authVersion: 1 } });
    await expect(app.get(SessionService).issue(login.user.id, 'mobile', 0)).rejects.toThrow();
    await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
  });
  it('liveness/readiness auth scope và MongoDB indexes được tạo', async () => {
    await request(app.getHttpServer()).get('/v1/health/readiness').expect(200);
    const indexes = await app.get(getModelToken(User.name)).collection.indexes();
    expect(indexes.some((index: any) => index.unique && index.key.normalizedEmail === 1)).toBe(true);
  });
});
