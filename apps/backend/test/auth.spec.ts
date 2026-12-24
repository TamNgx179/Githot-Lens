import 'reflect-metadata';
import { jest, describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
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
import { OAuthAttempt } from '../src/features/oauth/schemas/oauth-attempt.schema.js';
import { OAuthGrant } from '../src/features/oauth/schemas/oauth-grant.schema.js';
import { OAuthIdentity } from '../src/features/oauth/schemas/oauth-identity.schema.js';
import { pkceHash } from '../src/features/auth/services/browser-oauth.service.js';
import sharp from 'sharp';

describe('Auth HTTP + MongoDB transaction thực', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet;
  let runtime: ReturnType<typeof configureApp>;
  const emails: { email: string; purpose: string; token: string }[] = [];
  const mail = { sendToken: jest.fn(async (email: string, purpose: string, token: string) => { emails.push({ email, purpose, token }); }) };
  const google = {
    verifyIdentity: jest.fn<(idToken: string, nonce?: string) => Promise<{ subject: string; email: string; displayName?: string }>>(),
    authorizationUrl: jest.fn((state: string, nonce: string, verifier: string) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ state, nonce, code_challenge: pkceHash(verifier) })),
    exchangeCode: jest.fn<(code: string, verifier: string, nonceHash: string) => Promise<{ subject: string; email: string }>>(),
  };
  const password = 'Synthetic-password-2026!';
  const mobile = (path: string) => request(app.getHttpServer()).post('/v1/auth/' + path).set('X-Lens-Client', 'mobile');
  const web = (path: string) => request(app.getHttpServer()).post('/v1/auth/' + path).set('X-Lens-Client', 'web').set('Origin', 'https://lens.example');
  const me = (token: string) => request(app.getHttpServer()).get('/v1/users/me').auth(token, { type: 'bearer' });
  async function account(email: string) {
    return (await mobile('register').send({ email, password }).expect(201)).body;
  }
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_auth_test'), jwtSecret: randomBytes(48).toString('base64url'),
      smtpUrl: 'smtp://127.0.0.1:2525', mailFrom: 'test@lens.example', publicAuthUrl: 'https://lens.example/auth-action', webOrigins: ['https://lens.example'], googleAudiences: ['synthetic-client-id'], allowLegacyGoogleIdToken: true });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(config)
      .overrideProvider(MailService).useValue(mail).overrideProvider(GoogleOAuthService).useValue(google).compile();
    app = module.createNestApplication({ logger: false });
    runtime = configureApp(app, config); await app.init();
  });
  afterAll(async () => { if (app) await app.close(); if (mongo) await mongo.stop(); });
  beforeEach(async () => { await runtime.authRateLimitStore.resetAll(); google.verifyIdentity.mockReset(); google.exchangeCode.mockReset(); });

  it('public account links expose only explicitly configured HTTPS resources', async () => {
    const config = app.get(Configuration);
    Object.assign(config, { publicPrivacyUrl: '', publicDeletionUrl: '' });
    const call = () => request(app.getHttpServer()).get('/v1/auth/account-links');
    const empty = await call().expect(200);
    expect(empty.body).toEqual({ privacyUrl: null, deletionUrl: null });
    expect(empty.headers['cache-control']).toBe('no-store');
    try {
      Object.assign(config, { publicPrivacyUrl: 'https://lens.example/privacy', publicDeletionUrl: 'https://lens.example/delete' });
      expect((await call().expect(200)).body).toEqual({ privacyUrl: 'https://lens.example/privacy', deletionUrl: 'https://lens.example/delete' });
      config.validate();
      for (const value of ['http://lens.example', 'https://name:secret@lens.example', 'https://lens.example/?token=x', 'https://lens.example/#x']) {
        Object.assign(config, { publicPrivacyUrl: value });
        expect(() => config.validate()).toThrow();
      }
    } finally { Object.assign(config, { publicPrivacyUrl: '', publicDeletionUrl: '' }); }
  });

  it('public policy/deletion pages work without a session and never perform account mutations', async () => {
    for (const page of ['privacy', 'account-deletion']) {
      const response = await request(app.getHttpServer()).get(`/v1/public/${page}?email=ignored%40example.invalid`).expect(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain("form-action 'none'");
      expect(response.text).toContain('minhtam1792005@gmail.com');
      expect(response.text).toContain('Githot Lens');
      expect(response.text).not.toContain('ignored@example.invalid');
      expect(response.text).not.toMatch(/<script|<form|<input/i);
    }
    const deletion = await request(app.getHttpServer()).get('/v1/public/account-deletion').expect(200);
    expect(deletion.text).toContain('mailto:');
    expect(deletion.text).toContain('Ownership');
    expect(deletion.text).toContain('Google/device calendar events');
    await request(app.getHttpServer()).post('/v1/public/account-deletion').send({email:'ignored@example.invalid'}).expect(404);
  });

  async function browserStart(purpose = 'login', token?: string) {
    // Legacy browser compatibility tests remain separate from the mobile native flow.
    const verifier = randomBytes(32).toString('base64url');
    let call = mobile('google/start'); if (token) call = call.auth(token, { type: 'bearer' });
    const response = await call.send({ challenge: pkceHash(verifier), purpose }).expect(201);
    return { ...response.body, verifier };
  }
  async function nativeStart(purpose = 'login', token?: string) {
    const call = mobile('google/native/start').send({ purpose });
    return (await (token ? call.auth(token, { type: 'bearer' }) : call).expect(201)).body;
  }
  it('profile: owner-only, allowlist, optional fields and avatar limits', async () => {
    const a = await account('profile-a@example.com'), b = await account('profile-b@example.com');
    const patch = (body: object, token?: string) => {
      const call = request(app.getHttpServer()).patch('/v1/users/me').send(body);
      return token ? call.auth(token, { type: 'bearer' }) : call;
    };
    await patch({ displayName: 'Tam' }).expect(401);
    await patch({ roles: ['owner'] }, a.accessToken).expect(400);
    await patch({ phone: 'invalid phone' }, a.accessToken).expect(400);
    await patch({ displayName: null, pushEnabled: null }, a.accessToken).expect(400);
    await patch({ avatar: 'data:image/svg+xml;base64,abc' }, a.accessToken).expect(400);
    await patch({ avatar: 'data:image/jpeg;base64,YWJjZA==' }, a.accessToken).expect(400);
    const result = await patch({ displayName: '  Tâm  ', phone: '+84 123456789', address: 'HCM', avatar: '', pushEnabled: true }, a.accessToken).expect(200);
    expect(result.body.displayName).toBe('Tâm'); expect(result.body.phone).toBe('+84 123456789');
    expect(result.body.passwordHash).toBeUndefined(); expect(result.body.pushDevices).toBeUndefined();
    expect((await me(b.accessToken)).body.displayName).toBe('');
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#6D5EF6' } }).jpeg().toBuffer();
    const picture = await patch({ avatar: 'data:image/jpeg;base64,' + jpeg.toString('base64') }, a.accessToken).expect(200);
    expect(picture.body.avatar).toMatch(/^data:image\/jpeg;base64,/);
    const oversize = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#6D5EF6' } }).jpeg().toBuffer();
    await patch({ avatar: 'data:image/jpeg;base64,' + oversize.toString('base64') }, a.accessToken).expect(400);
    await patch({ address: '', phone: '' }, a.accessToken).expect(200);
  });
  it('FCM token switches account without exposing or retaining the previous owner binding', async () => {
    const a = await account('push-switch-a@example.com'), b = await account('push-switch-b@example.com');
    const token = 'synthetic-fcm-account-switch-token';
    for (const owner of [a, b]) await request(app.getHttpServer()).post('/v1/notifications/devices').auth(owner.accessToken, { type: 'bearer' }).send({ installationId: 'installation-switch-001', token }).expect(201);
    expect((await app.get(getModelToken(User.name)).findById(a.user.id).select('+pushDevices')).pushDevices).toHaveLength(0);
    expect((await app.get(getModelToken(User.name)).findById(b.user.id).select('+pushDevices')).pushDevices).toHaveLength(1);
  });
  it('push devices: authenticated, bounded, idempotent, private and deleted with account', async () => {
    const a = await account('push-a@example.com');
    await request(app.getHttpServer()).post('/v1/notifications/devices').send({}).expect(401);
    const register = (id: string, token: string) => request(app.getHttpServer()).post('/v1/notifications/devices').auth(a.accessToken, { type: 'bearer' }).send({ installationId: id, token });
    await register('bad', 'invalid').expect(400);
    for (let i = 0; i < 7; i++) await register('installation-id-000' + i, 'synthetic-fcm-token-000' + i).expect(201);
    await register('installation-id-0006', 'synthetic-fcm-token-0006').expect(201);
    const stored = await app.get(getModelToken(User.name)).findById(a.user.id).select('+pushDevices');
    const speak = (language?: string) => request(app.getHttpServer()).post('/v1/notifications/devices').auth(a.accessToken, { type: 'bearer' }).send({ installationId: 'installation-id-0006', token: 'synthetic-fcm-token-0006', language });
    const spoken = async () => (await app.get(getModelToken(User.name)).findById(a.user.id).select('+pushDevices')).pushDevices.at(-1).language;
    await speak('xx').expect(400); await speak('vi').expect(201); expect(await spoken()).toBe('vi'); await speak('en').expect(201); expect(await spoken()).toBe('en');
    expect(stored.pushDevices).toHaveLength(5); expect((await me(a.accessToken)).body.pushDevices).toBeUndefined();
    await request(app.getHttpServer()).delete('/v1/notifications/devices').auth(a.accessToken, { type: 'bearer' }).send({ installationId: 'installation-id-0006' }).expect(200);
    const remaining = await app.get(getModelToken(User.name)).findById(a.user.id).select('+pushDevices'); expect(remaining.pushDevices).toHaveLength(4);
    await request(app.getHttpServer()).delete('/v1/users/me').auth(a.accessToken, { type: 'bearer' }).send({ currentPassword: password }).expect(200);
    expect(await app.get(getModelToken(User.name)).findById(a.user.id)).toBeNull();
  });
  it('register chấp nhận mật khẩu 8 ký tự, trả phiên ngay; chặn 7 ký tự', async () => {
    await mobile('register').send({ email: 'minimum-seven@example.com', password: '1234567' }).expect(400);
    const result = await mobile('register').send({ email: 'minimum-eight@example.com', password: '12345678' }).expect(201);
    await me(result.body.accessToken).expect(200);
    await mobile('login').send({ email: 'minimum-eight@example.com', password: '12345678' }).expect(201);
  });
  it('native-only runtime khóa endpoint ID token không challenge', async () => {
    const config = app.get(Configuration);
    Object.assign(config, { allowLegacyGoogleIdToken: false });
    try { await mobile('google').send({ idToken: 'synthetic' }).expect(403); expect(google.verifyIdentity).not.toHaveBeenCalled(); }
    finally { Object.assign(config, { allowLegacyGoogleIdToken: true }); }
  });
  it('native Google: server nonce, replay và hai request đồng thời chỉ cấp một phiên', async () => {
    const start = await nativeStart();
    expect(start.nonce).toMatch(/^[a-f0-9]{64}$/);
    google.verifyIdentity.mockResolvedValue({ subject: 'native-login-sub', email: 'native-login@example.com', displayName: ' Google Example ' });
    const calls = await Promise.all([mobile('google/native').send({ challengeId: start.challengeId, idToken: 'synthetic-native' }), mobile('google/native').send({ challengeId: start.challengeId, idToken: 'synthetic-native' })]);
    expect(calls.map(call => call.status).sort()).toEqual([201, 401]);
    expect(google.verifyIdentity).toHaveBeenCalledWith('synthetic-native', start.nonce);
    expect(google.verifyIdentity).toHaveBeenCalledTimes(1);
    const success = calls.find(call => call.status === 201)!;
    expect(success.body.refreshToken).toBeDefined();
    expect((await me(success.body.accessToken).expect(200)).body.displayName).toBe('Google Example');
  });
  it('backfills a blank Google profile and preserves a custom Lens name on later sign-ins', async () => {
    const identity = { subject: 'google-profile-backfill', email: 'google-profile-backfill@lens.example' };
    const signIn = async (displayName?: string) => {
      google.verifyIdentity.mockResolvedValue({ ...identity, displayName });
      const start = await nativeStart();
      return (await mobile('google/native').send({ challengeId: start.challengeId, idToken: 'synthetic-native' }).expect(201)).body;
    };
    const before = await signIn();
    const updated = await signIn('Google Name');
    expect(updated.user).toMatchObject({ id: before.user.id, displayName: 'Google Name' });
    await app.get(getModelToken(User.name)).updateOne({ _id: updated.user.id }, { $set: { displayName: 'Custom Lens Name' } });
    expect((await signIn('New Google Name')).user.displayName).toBe('Custom Lens Name');
  });
  it('native Google: expiry, invalid token, web mode và link thiếu bearer không cấp phiên', async () => {
    await mobile('google/native/start').send({ purpose: 'link' }).expect(401);
    await web('google/native/start').send({ purpose: 'login' }).expect(403);
    await mobile('google/native').send({ challengeId: 'bad', idToken: 'x' }).expect(400);
    const expired = await nativeStart();
    await app.get(getModelToken(OAuthAttempt.name)).updateOne({ stateHash: (await import('../src/features/auth/security/session.service.js')).tokenHash(expired.challengeId) }, { $set: { expiresAt: new Date(0) } });
    await mobile('google/native').send({ challengeId: expired.challengeId, idToken: 'synthetic' }).expect(401);
    expect(google.verifyIdentity).not.toHaveBeenCalled();
    const start = await nativeStart(); google.verifyIdentity.mockRejectedValue(new (await import('@nestjs/common')).UnauthorizedException());
    await mobile('google/native').send({ challengeId: start.challengeId, idToken: 'invalid' }).expect(401);
    await mobile('google/native').send({ challengeId: start.challengeId, idToken: 'invalid' }).expect(401);
    expect(google.verifyIdentity).toHaveBeenCalledTimes(1);
  });
  it('native Google: link đúng owner, chặn đổi password; proof xóa account dùng một lần', async () => {
    const owner = await account('native-link@example.com');
    google.verifyIdentity.mockResolvedValue({ subject: 'native-linked-sub', email: 'native-link@example.com' });
    const link = await nativeStart('link', owner.accessToken);
    const other = await account('native-other@example.com');
    await mobile('google/native').auth(other.accessToken, { type: 'bearer' }).send({ challengeId: link.challengeId, idToken: 'synthetic' }).expect(401);
    await mobile('google/native').auth(owner.accessToken, { type: 'bearer' }).send({ challengeId: link.challengeId, idToken: 'synthetic' }).expect(201);
    const start = await nativeStart('reauth', owner.accessToken);
    const proof = await mobile('google/native').auth(owner.accessToken, { type: 'bearer' }).send({ challengeId: start.challengeId, idToken: 'synthetic' }).expect(201);
    expect(proof.body.accessToken).toBeUndefined();
    await request(app.getHttpServer()).delete('/v1/users/me').set('X-Lens-Client', 'mobile').auth(owner.accessToken, { type: 'bearer' }).send({ idToken: 'synthetic' }).expect(400);
    expect((await me(owner.accessToken)).body.canChangePassword).toBe(false);
    await mobile('change-password').auth(owner.accessToken, { type: 'bearer' }).send({ reauthToken: proof.body.reauthToken, newPassword: 'New-native-password-2026!' }).expect(403);
    await request(app.getHttpServer()).delete('/v1/users/me').set('X-Lens-Client', 'mobile').auth(owner.accessToken, { type: 'bearer' }).send({ reauthToken: proof.body.reauthToken }).expect(200);
    await request(app.getHttpServer()).delete('/v1/users/me').set('X-Lens-Client', 'mobile').auth(owner.accessToken, { type: 'bearer' }).send({ reauthToken: proof.body.reauthToken }).expect(401);
  });
  it('Google-only native deletion uses the active Lens session without calling Google again', async () => {
    google.verifyIdentity.mockResolvedValue({ subject: 'session-delete-sub', email: 'session-delete@lens.example' });
    const start = await nativeStart();
    const login = (await mobile('google/native').send({ challengeId: start.challengeId, idToken: 'synthetic' }).expect(201)).body;
    const other = await account('delete-session-other@lens.example');
    const calls = google.verifyIdentity.mock.calls.length;
    const remove = () => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' });
    await request(app.getHttpServer()).delete('/v1/users/me').send({}).expect(401);
    await remove().send({ userId: other.user.id }).expect(400);
    await me(login.accessToken).expect(200); await me(other.accessToken).expect(200);
    await remove().send({}).expect(200);
    expect(google.verifyIdentity.mock.calls.length).toBe(calls);
    await me(login.accessToken).expect(401); await mobile('refresh').send({ refreshToken: login.refreshToken }).expect(401);
    await me(other.accessToken).expect(200);
    for (const name of [AuthSession.name, PasswordReset.name, EmailVerification.name, OAuthIdentity.name, OAuthAttempt.name, OAuthGrant.name]) {
      expect(await app.get(getModelToken(name)).countDocuments({ userId: login.user.id })).toBe(0);
    }
    expect(await app.get(getModelToken(User.name)).findById(login.user.id)).toBeNull();
  });
  it.each(['expired', 'revoked'])('Google-only session-only deletion rejects %s Lens sessions', async reason => {
    google.verifyIdentity.mockResolvedValue({ subject: `inactive-delete-${reason}`, email: `inactive-${reason}@lens.example` });
    const start = await nativeStart();
    const login = (await mobile('google/native').send({ challengeId: start.challengeId, idToken: 'synthetic' }).expect(201)).body;
    const update = reason === 'expired' ? { expiresAt: new Date(0) } : { revokedAt: new Date() };
    await app.get(getModelToken(AuthSession.name)).updateMany({ userId: login.user.id }, { $set: update });
    await request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' }).send({}).expect(401);
    expect(await app.get(getModelToken(User.name)).findById(login.user.id)).not.toBeNull();
  });
  it('email and mixed Google/password accounts delete through a valid Lens session without a password', async () => {
    const login = await account('delete-mixed-policy@lens.example');
    const remove = () => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' });
    await app.get(getModelToken(OAuthIdentity.name)).create({ userId: login.user.id, provider: 'google', subject: 'delete-mixed-policy-sub' });
    await remove().send({ currentPassword: 'wrong' }).expect(401);
    await me(login.accessToken).expect(200);
    await remove().send({}).expect(200);
  });
  it('legacy Google-only native proof remains validated when supplied explicitly', async () => {
    google.verifyIdentity.mockResolvedValue({ subject: 'native-delete-sub', email: 'native-delete@lens.example' });
    const loginStart = await nativeStart();
    const login = (await mobile('google/native').send({ challengeId: loginStart.challengeId, idToken: 'synthetic' }).expect(201)).body;
    const remove = (reauthToken: string) => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' }).send({ reauthToken });
    const wrong = await nativeStart('reauth', login.accessToken);
    google.verifyIdentity.mockResolvedValue({ subject: 'other-sub', email: 'other@lens.example' });
    await mobile('google/native').auth(login.accessToken, { type: 'bearer' }).send({ challengeId: wrong.challengeId, idToken: 'synthetic' }).expect(401);
    await me(login.accessToken).expect(200);
    google.verifyIdentity.mockResolvedValue({ subject: 'native-delete-sub', email: 'native-delete@lens.example' });
    const proof = async () => {
      const start = await nativeStart('reauth', login.accessToken);
      return (await mobile('google/native').auth(login.accessToken, { type: 'bearer' }).send({ challengeId: start.challengeId, idToken: 'synthetic' }).expect(201)).body.reauthToken;
    };
    const expired = await proof();
    await app.get(getModelToken(OAuthGrant.name)).updateOne({ codeHash: tokenHash(expired) }, { $set: { expiresAt: new Date(0) } });
    await remove(expired).expect(401); await me(login.accessToken).expect(200);
    await remove(await proof()).expect(200); await me(login.accessToken).expect(401);
    for (const name of [AuthSession.name, PasswordReset.name, EmailVerification.name, OAuthIdentity.name, OAuthAttempt.name, OAuthGrant.name]) {
      expect(await app.get(getModelToken(name)).countDocuments({ userId: login.user.id })).toBe(0);
    }
    expect(await app.get(getModelToken(User.name)).findById(login.user.id)).toBeNull();
  });
  const callback = (state: string, values: Record<string, string> = { code: 'synthetic-google-code' }) =>
    request(app.getHttpServer()).get('/v1/auth/google/callback').query({ state, ...values });
  async function handoff(start: any) {
    const result = await callback(start.state).expect(302);
    const url = new URL(result.headers.location);
    expect(url.protocol).toBe('githotlens:'); expect(url.searchParams.get('state')).toBe(start.state);
    expect(result.headers.location).not.toMatch(/accessToken|refreshToken|id_token/);
    return url.searchParams.get('code')!;
  }
  it('browser OAuth: state hash/single-use, handoff PKCE, không token trong redirect, chỉ một exchange thắng', async () => {
    const start = await browserStart();
    const record = await app.get(getModelToken(OAuthAttempt.name)).findOne({ stateHash: tokenHash(start.state) }).select('+stateHash +nonceHash');
    expect(record.stateHash).not.toBe(start.state);
    const nonce = new URL(start.authorizationUrl).searchParams.get('nonce')!;
    expect(record.nonceHash).toBe(tokenHash(nonce));
    google.exchangeCode.mockResolvedValue({ subject: 'browser-sub', email: 'browser@lens.example' });
    const code = await handoff(start);
    expect(google.exchangeCode).toHaveBeenCalledWith('synthetic-google-code', expect.any(String), tokenHash(nonce));
    await callback(start.state).expect(400); expect(google.exchangeCode).toHaveBeenCalledTimes(1);
    await mobile('google/exchange').send({ code, verifier: randomBytes(32).toString('base64url') }).expect(401);
    const outcomes = await Promise.all([mobile('google/exchange').send({ code, verifier: start.verifier }), mobile('google/exchange').send({ code, verifier: start.verifier })]);
    expect(outcomes.map(item => item.status).sort()).toEqual([201, 401]);
    const result = outcomes.find(item => item.status === 201)!.body;
    expect(result.refreshToken).toBeDefined(); await me(result.accessToken).expect(200);
    expect(await app.get(getModelToken(OAuthGrant.name)).countDocuments({ codeHash: tokenHash(code) })).toBe(1);
  });
  it('state sai/hết hạn bị chặn trước Google; hủy và lỗi provider chỉ trả mã lỗi an toàn', async () => {
    await callback(randomBytes(32).toString('base64url')).expect(400);
    await request(app.getHttpServer()).get('/v1/auth/google/callback').query({ state: ['x', 'y'], code: 'x' }).expect(400);
    const expired = await browserStart();
    await app.get(getModelToken(OAuthAttempt.name)).updateOne({ stateHash: tokenHash(expired.state) }, { $set: { expiresAt: new Date(0) } });
    await callback(expired.state).expect(400); expect(google.exchangeCode).not.toHaveBeenCalled();
    const cancel = await browserStart();
    const response = await callback(cancel.state, { error: 'access_denied' }).expect(302);
    expect(new URL(response.headers.location).searchParams.get('error')).toBe('OAUTH_CANCELLED');
    await callback(cancel.state).expect(400);
    const failed = await browserStart(); google.exchangeCode.mockRejectedValue(new Error('synthetic upstream detail'));
    const failure = await callback(failed.state).expect(302);
    expect(failure.headers.location).toContain('GOOGLE_UNAVAILABLE'); expect(failure.headers.location).not.toContain('upstream');
  });
  it('link cần phiên hiện tại và không tự ghép email; chỉ ghi identity sau handoff được xác thực', async () => {
    const login = await account('browser-link@lens.example');
    await mobile('google/start').send({ challenge: pkceHash('x'), purpose: 'link' }).expect(401);
    const start = await browserStart('link', login.accessToken);
    google.exchangeCode.mockResolvedValue({ subject: 'browser-link-sub', email: 'browser-link@lens.example' });
    const code = await handoff(start);
    expect(await app.get(getModelToken(OAuthIdentity.name)).countDocuments({ subject: 'browser-link-sub' })).toBe(0);
    await mobile('google/exchange').send({ code, verifier: start.verifier }).expect(401);
    await mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code, verifier: start.verifier }).expect(201);
    expect(await app.get(getModelToken(OAuthIdentity.name)).countDocuments({ subject: 'browser-link-sub', userId: login.user.id })).toBe(1);
    const mismatch = await browserStart('link', login.accessToken);
    google.exchangeCode.mockResolvedValue({ subject: 'another-sub', email: 'another@lens.example' });
    const response = await callback(mismatch.state).expect(302);
    expect(response.headers.location).toContain('ACCOUNT_LINK_CONFLICT');
  });
  it('Google OAuth không được tạo/đổi mật khẩu; proof không vượt qua chính sách', async () => {
    google.verifyIdentity.mockResolvedValue({ subject: 'proof-sub', email: 'proof@lens.example' });
    const login = (await mobile('google').send({ idToken: 'synthetic' }).expect(201)).body;
    expect((await me(login.accessToken)).body.hasPassword).toBe(false);
    expect((await me(login.accessToken)).body.canChangePassword).toBe(false);
    const start = await browserStart('reauth', login.accessToken);
    google.exchangeCode.mockResolvedValue({ subject: 'proof-sub', email: 'proof@lens.example' });
    const code = await handoff(start);
    const proof = (await mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code, verifier: start.verifier }).expect(201)).body;
    const other = await account('proof-other@lens.example');
    await mobile('change-password').auth(other.accessToken, { type: 'bearer' }).send({ reauthToken: proof.reauthToken, newPassword: password }).expect(401);
    const denied = await mobile('change-password').auth(login.accessToken, { type: 'bearer' }).send({ reauthToken: proof.reauthToken, newPassword: password }).expect(403);
    expect(denied.body.code).toBe('GOOGLE_PASSWORD_UNSUPPORTED');
    expect((await me(login.accessToken).expect(200)).body.hasPassword).toBe(false);
    await mobile('login').send({ email: 'proof@lens.example', password }).expect(401);
  });
  it('Profile cho email account đổi mật khẩu, nhưng ẩn và chặn khi đã có Google identity', async () => {
    const login = await account('password-policy@lens.example');
    expect((await me(login.accessToken)).body.canChangePassword).toBe(true);
    await app.get(getModelToken(OAuthIdentity.name)).create({ userId: login.user.id, provider: 'google', subject: 'password-policy-sub' });
    const profile = (await me(login.accessToken)).body;
    expect(profile.hasPassword).toBe(true);
    expect(profile.canChangePassword).toBe(false);
    await mobile('change-password').auth(login.accessToken, { type: 'bearer' }).send({ currentPassword: password, newPassword: 'another-safe-password' }).expect(403);
    await me(login.accessToken).expect(200);
  });
  it('handoff hết hạn và phiên đã logout không được link; email bridge không nhúng query token', async () => {
    const login = await account('revoked-link@lens.example'), start = await browserStart('link', login.accessToken);
    google.exchangeCode.mockResolvedValue({ subject: 'revoked-link-sub', email: 'revoked-link@lens.example' });
    const code = await handoff(start);
    await mobile('logout').send({ refreshToken: login.refreshToken }).expect(201);
    await mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code, verifier: start.verifier }).expect(401);
    expect(await app.get(getModelToken(OAuthIdentity.name)).countDocuments({ subject: 'revoked-link-sub' })).toBe(0);
    await app.get(getModelToken(OAuthGrant.name)).updateOne({ codeHash: tokenHash(code) }, { $set: { expiresAt: new Date(0) } });
    await mobile('google/exchange').send({ code, verifier: start.verifier }).expect(401);
    const bridge = await request(app.getHttpServer()).get('/v1/auth/action?token=UNTRUSTED_SENTINEL').expect(200);
    expect(bridge.text).not.toContain('UNTRUSTED_SENTINEL'); expect(bridge.text).toContain('githotlens://auth/action');
    expect(bridge.headers['content-security-policy']).toContain('sha256-'); expect(bridge.headers['cache-control']).toBe('no-store');
  });
  it('Google chưa cấu hình thì 503 và không tạo OAuth attempt', async () => {
    const model = app.get(getModelToken(OAuthAttempt.name)), before = await model.countDocuments();
    google.authorizationUrl.mockImplementationOnce(() => { throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' }); });
    const result = await mobile('google/start').send({ challenge: pkceHash('synthetic'), purpose: 'login' }).expect(503);
    expect(result.body.code).toBe('GOOGLE_NOT_CONFIGURED'); expect(await model.countDocuments()).toBe(before);
  });
  it('hai link Google đồng thời chỉ một identity/user/provider thắng', async () => {
    const login = await account('link-race@lens.example');
    const first = await browserStart('link', login.accessToken), second = await browserStart('link', login.accessToken);
    google.exchangeCode.mockResolvedValueOnce({ subject: 'link-race-one', email: 'link-race@lens.example' }).mockResolvedValueOnce({ subject: 'link-race-two', email: 'link-race@lens.example' });
    const one = await handoff(first), two = await handoff(second);
    const results = await Promise.all([
      mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code: one, verifier: first.verifier }),
      mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code: two, verifier: second.verifier }),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    expect(await app.get(getModelToken(OAuthIdentity.name)).countDocuments({ userId: login.user.id, provider: 'google' })).toBe(1);
  });
  it('Google-only delete có proof; expired proof không xóa, proof mới cleanup OAuth collections', async () => {
    google.verifyIdentity.mockResolvedValue({ subject: 'delete-proof-sub', email: 'delete-proof@lens.example' });
    const login = (await mobile('google').send({ idToken: 'synthetic' }).expect(201)).body;
    google.exchangeCode.mockResolvedValue({ subject: 'delete-proof-sub', email: 'delete-proof@lens.example' });
    const proof = async () => {
      const start = await browserStart('reauth', login.accessToken), code = await handoff(start);
      return (await mobile('google/exchange').auth(login.accessToken, { type: 'bearer' }).send({ code, verifier: start.verifier }).expect(201)).body.reauthToken;
    };
    const expired = await proof();
    await app.get(getModelToken(OAuthGrant.name)).updateOne({ codeHash: tokenHash(expired) }, { $set: { expiresAt: new Date(0) } });
    const remove = (reauthToken: string) => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' }).send({ reauthToken });
    await remove(expired).expect(401); await me(login.accessToken).expect(200);
    await remove(await proof()).expect(200); await me(login.accessToken).expect(401);
    for (const name of [OAuthAttempt.name, OAuthGrant.name, OAuthIdentity.name]) expect(await app.get(getModelToken(name)).countDocuments({ userId: login.user.id })).toBe(0);
  });

  it('đăng ký trả phiên ngay, không mail và không giả email đã xác minh', async () => {
    const before = mail.sendToken.mock.calls.length;
    const result = await mobile('register').send({ email: 'direct@lens.example', password }).expect(201);
    expect(result.body.accessToken).toEqual(expect.any(String));
    expect(result.body.refreshToken).toEqual(expect.any(String));
    expect(result.body.user).toMatchObject({ roles: ['user'], emailVerified: false });
    expect(mail.sendToken.mock.calls.length).toBe(before);
    await me(result.body.accessToken).expect(200);
    await mobile('refresh').send({ refreshToken: result.body.refreshToken }).expect(201);
    await mobile('login').send({ email: 'direct@lens.example', password }).expect(201);
  });
  it('register không nhận role, hash password và không tạo verification', async () => {
    await mobile('register').send({ email: 'invalid@lens.example', password, roles: ['owner'] }).expect(400);
    await mobile('register').send({ email: 'short@lens.example', password: 'short' }).expect(400);
    await mobile('register').send({ email: 'pending@lens.example', password }).expect(201);
    const response = await mobile('login').send({ email: 'pending@lens.example', password }).expect(201);
    expect(response.body.user.roles).toEqual(['user']); expect(response.body.user.passwordHash).toBeUndefined();
    const user = await app.get(getModelToken(User.name)).findOne({ normalizedEmail: 'pending@lens.example' }).select('+passwordHash');
    expect(user.passwordHash).toMatch(/^\$argon2id\$/); expect(user.passwordHash).not.toEqual(password);
    expect(await app.get(getModelToken(EmailVerification.name)).countDocuments({ userId: String(user._id) })).toBe(0);
  });
  it('đăng ký trùng không đổi password hoặc cấp phiên cho người khác', async () => {
    const email = 'preclaim@lens.example', chosen = 'Owner-chosen-password-2026!';
    await mobile('register').send({ email, password }).expect(201);
    const duplicate = await mobile('register').send({ email, password: chosen }).expect(409);
    expect(duplicate.body.code).toBe('ACCOUNT_EXISTS'); expect(duplicate.body.accessToken).toBeUndefined();
    await mobile('login').send({ email, password }).expect(201);
    await mobile('login').send({ email, password: chosen }).expect(401);
  });
  it('register đồng thời chỉ tạo một account/session', async () => {
    const email = 'register-race@lens.example';
    const responses = await Promise.all([mobile('register').send({ email, password }), mobile('register').send({ email, password })]);
    expect(responses.map(item => item.status).sort()).toEqual([201, 409]);
    const winner = responses.find(item => item.status === 201)!.body;
    expect(await app.get(getModelToken(User.name)).countDocuments({ normalizedEmail: email })).toBe(1);
    expect(await app.get(getModelToken(AuthSession.name)).countDocuments({ userId: winner.user.id })).toBe(1);
  });
  it('lỗi tạo session rollback account, không để email bị chiếm', async () => {
    const sessions = app.get(getModelToken(AuthSession.name));
    const failure = jest.spyOn(sessions, 'create').mockRejectedValueOnce(new Error('synthetic DB failure'));
    try { await mobile('register').send({ email: 'register-rollback@lens.example', password }).expect(500); }
    finally { failure.mockRestore(); }
    expect(await app.get(getModelToken(User.name)).countDocuments({ normalizedEmail: 'register-rollback@lens.example' })).toBe(0);
    await mobile('register').send({ email: 'register-rollback@lens.example', password }).expect(201);
  });
  it('web register trả cookie, không để refresh trong JSON', async () => {
    const response = await web('register').send({ email: 'web-register@lens.example', password }).expect(201);
    expect(response.body.accessToken).toEqual(expect.any(String)); expect(response.body.refreshToken).toBeUndefined();
    expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(response.headers['set-cookie'][0]).toContain('Secure');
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
    await account('mailfail@lens.example');
    mail.sendToken.mockRejectedValueOnce(new Error('SMTP unavailable'));
    const response = await mobile('forgot-password').send({ email: 'mailfail@lens.example' }).expect(201);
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
  it('xóa tài khoản qua phiên Lens, cleanup mọi collection auth và chặn token cũ', async () => {
    const login = await account('delete@lens.example');
    const remove = () => request(app.getHttpServer()).delete('/v1/users/me').auth(login.accessToken, { type: 'bearer' });
    await remove().send({ currentPassword: 'wrong' }).expect(401);
    await me(login.accessToken).expect(200);
    await remove().send({}).expect(200);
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
  it('quên mật khẩu gửi đúng từng user, không gửi tất cả về MAIL_FROM', async () => {
    for (const email of ['recipient-one@example.com', 'recipient-two@example.com']) {
      await account(email);
      const before = mail.sendToken.mock.calls.length;
      await mobile('forgot-password').send({ email: email.toUpperCase() }).expect(201);
      expect(mail.sendToken.mock.calls[before]).toEqual([email, 'reset-password', expect.any(String)]);
      expect(mail.sendToken.mock.calls[before][0]).not.toBe(app.get(Configuration).mailFrom);
    }
  });
  it('limiter vẫn chặn request thứ 101, không tắt giới hạn để chạy test', async () => {
    for (let i = 0; i < 100; i++) await request(app.getHttpServer()).get('/v1/auth/action').expect(200);
    const result = await request(app.getHttpServer()).get('/v1/auth/action').expect(429);
    expect(result.body.code).toBe('AUTH_RATE_LIMIT');
  });
});
