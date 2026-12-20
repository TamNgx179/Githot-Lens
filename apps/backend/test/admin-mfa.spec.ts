import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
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
import { ADMIN_MFA_LOCK_MS, ADMIN_MFA_SESSION_MS, ADMIN_MFA_STEP_UP_MS, AdminMfaService } from '../src/features/platform-admin/mfa/admin-mfa.service.js';
import { base32Decode, base32Encode, hotp, matchTotp, otpauthUri, totp } from '../src/features/platform-admin/mfa/totp.js';

const password = 'Synthetic-admin-mfa-password!';

describe('TOTP primitives (RFC 6238 / RFC 4226 vectors)', () => {
  // RFC 6238 Appendix B, SHA-1 seed "12345678901234567890"; 8-digit vectors truncated to the last 6 digits.
  const seed = base32Encode(Buffer.from('12345678901234567890'));
  it('matches the published vectors', () => {
    expect(base32Decode(seed).toString()).toBe('12345678901234567890');
    for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']] as const)
      expect(totp(seed, seconds * 1000)).toBe(code);
    expect(hotp(Buffer.from('12345678901234567890'), 0)).toBe('755224'); // RFC 4226 Appendix D
  });
  it('accepts ±1 step for clock drift, nothing further, and only six digits', () => {
    const at = 1_800_000_000_000;
    expect(matchTotp(seed, totp(seed, at - 30_000), at)).toBe(Math.floor(at / 30_000) - 1);
    expect(matchTotp(seed, totp(seed, at + 30_000), at)).toBe(Math.floor(at / 30_000) + 1);
    expect(matchTotp(seed, totp(seed, at - 90_000), at)).toBeNull();
    for (const bad of ['', '12345', '1234567', 'abcdef']) expect(matchTotp(seed, bad, at)).toBeNull();
  });
  it('builds a standard otpauth URI', () => {
    const uri = new URL(otpauthUri('JBSWY3DPEHPK3PXP', 'ops@example.invalid'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.searchParams.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(uri.searchParams.get('issuer')).toBe('Lens Admin');
  });
});

describe('Password-session admin access and legacy MFA compatibility (real Mongo replica set)', () => {
  let app: INestApplication, mongo: MongoMemoryReplSet, db: driver.Db, clock: number;
  const http = () => request(app.getHttpServer());
  const mfa = () => app.get(AdminMfaService);
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const admin = async (roles = ['user', 'operator']) => {
    const body = (await http().post('/v1/auth/register').set('X-Lens-Client', 'mobile')
      .send({ email: `mfa-${randomUUID()}@example.invalid`, password }).expect(201)).body as { accessToken: string; refreshToken: string; user: { id: string; email: string } };
    await db.collection('users').updateOne({ _id: new Types.ObjectId(body.user.id) }, { $set: { roles } });
    return body;
  };
  /** Enrolls through the public API and returns the secret, as an authenticator app would hold it. */
  const enroll = async (token: string) => {
    const setup = (await http().post('/v1/admin/mfa/setup').set(as(token)).expect(200)).body as { secret: string; otpauthUri: string };
    expect((await http().post('/v1/admin/mfa/enable').set(as(token)).send({ code: totp(setup.secret, clock) }).expect(200)).body).toMatchObject({ state: 'verified' });
    return setup.secret;
  };
  const advance = (ms: number) => { clock += ms; };
  const flagPatch = (token: string, revision: number) => http().patch('/v1/admin/flags/ragAnswer').set(as(token))
    .send({ enabled: revision % 2 === 1, expectedRevision: revision, reason: 'MFA week 6 test' });

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    const config = Object.assign(new Configuration(), { mongoUri: mongo.getUri('lens_admin_mfa_test'), jwtSecret: randomBytes(48).toString('base64url'), webOrigins: ['https://admin.lens.example'] });
    const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(Configuration).useValue(config).compile();
    app = module.createNestApplication({ logger: false }); configureApp(app, config); await app.init();
    db = app.get<Connection>(getConnectionToken()).db!;
  });
  afterAll(async () => { await app?.close(); await mongo?.stop(); });
  beforeEach(() => { clock = Date.now(); mfa().now = () => clock; });

  it('an admin without a factor can read every admin view and write with role, reason and revision checks', async () => {
    const operator = await admin();
    const me = (await http().get('/v1/admin/me').set(as(operator.accessToken)).expect(200)).body;
    expect(me).toEqual({ userId: operator.user.id, roles: ['operator'], canWrite: true });
    for (const path of ['/v1/admin/status', '/v1/admin/flags', '/v1/admin/audit', '/v1/admin/reports'])
      await http().get(path).set(as(operator.accessToken)).expect(200);
    await flagPatch(operator.accessToken, 0).expect(200);
    await flagPatch(operator.accessToken, 0).expect(409);
    await http().patch('/v1/admin/flags/ragAnswer').set(as(operator.accessToken)).send({ enabled: true, expectedRevision: 1 }).expect(400);
    expect(await db.collection('admin_audit').findOne({ action: 'flag.update', actorId: operator.user.id })).toBeTruthy();
    // Ordinary users never reach enrollment.
    const user = await admin(['user']);
    await http().post('/v1/admin/mfa/setup').set(as(user.accessToken)).expect(403);
    await http().get('/v1/admin/mfa').expect(401);
  });

  it('enrollment stores only an encrypted secret, needs a valid first code, audits, and cannot be replaced from the web', async () => {
    const operator = await admin();
    const setup = (await http().post('/v1/admin/mfa/setup').set(as(operator.accessToken)).expect(200)).body;
    expect(setup.otpauthUri).toContain(encodeURIComponent(operator.user.email));
    const stored = await db.collection('admin_mfa').findOne({ _id: operator.user.id as never });
    expect(stored).toMatchObject({ state: 'pending' });
    expect(JSON.stringify(stored)).not.toContain(setup.secret);
    expect((await http().post('/v1/admin/mfa/enable').set(as(operator.accessToken)).send({ code: '000000' }).expect(403)).body.code).toMatch(/^MFA_CODE_/);
    await http().post('/v1/admin/mfa/enable').set(as(operator.accessToken)).send({ code: totp(setup.secret, clock) }).expect(200);
    expect((await http().get('/v1/admin/mfa').set(as(operator.accessToken)).expect(200)).body.state).toBe('verified');
    await http().get('/v1/admin/status').set(as(operator.accessToken)).expect(200);
    // A stolen password + session cannot swap the factor for the attacker's own.
    expect((await http().post('/v1/admin/mfa/setup').set(as(operator.accessToken)).expect(409)).body).toMatchObject({ code: 'MFA_ALREADY_ENABLED' });
    const audit = (await http().get('/v1/admin/audit').set(as(operator.accessToken)).expect(200)).body.items;
    expect(audit.find((row: { action: string }) => row.action === 'mfa.enable')).toMatchObject({ actorId: operator.user.id, target: operator.user.id, after: { mfa: 'totp' } });
    expect(JSON.stringify(audit)).not.toContain(setup.secret);
  });

  it('an abandoned enrollment expires', async () => {
    const operator = await admin();
    const setup = (await http().post('/v1/admin/mfa/setup').set(as(operator.accessToken)).expect(200)).body;
    advance(11 * 60_000);
    expect((await http().post('/v1/admin/mfa/enable').set(as(operator.accessToken)).send({ code: totp(setup.secret, clock) }).expect(409)).body).toMatchObject({ code: 'MFA_SETUP_EXPIRED' });
  });

  it('a new password login uses admin without verifying the retained legacy factor', async () => {
    const operator = await admin();
    const secret = await enroll(operator.accessToken);
    const second = (await http().post('/v1/auth/login').set('X-Lens-Client', 'mobile').send({ email: operator.user.email, password }).expect(201)).body;
    expect((await http().get('/v1/admin/mfa').set(as(second.accessToken)).expect(200)).body.state).toBe('required');
    await http().get('/v1/admin/status').set(as(second.accessToken)).expect(200);
    // Same 30 s step as the enrollment code: replay.
    expect((await http().post('/v1/admin/mfa/verify').set(as(second.accessToken)).send({ code: totp(secret, clock) }).expect(403)).body).toMatchObject({ code: 'MFA_CODE_REUSED' });
    advance(30_000);
    const code = totp(secret, clock);
    await http().post('/v1/admin/mfa/verify').set(as(second.accessToken)).send({ code }).expect(200);
    await http().get('/v1/admin/status').set(as(second.accessToken)).expect(200);
    expect((await http().post('/v1/admin/mfa/verify').set(as(second.accessToken)).send({ code }).expect(403)).body).toMatchObject({ code: 'MFA_CODE_REUSED' });
  });

  it('stale legacy factor timestamps never block reads or authorized writes', async () => {
    const operator = await admin();
    await enroll(operator.accessToken);
    const revision = (await db.collection('feature_flags').findOne({ _id: 'ragAnswer' as never }))?.revision ?? 0;
    await flagPatch(operator.accessToken, revision).expect(200);
    advance(ADMIN_MFA_STEP_UP_MS + 1000);
    await http().get('/v1/admin/flags').set(as(operator.accessToken)).expect(200);
    await flagPatch(operator.accessToken, revision + 1).expect(200);
    // Invalid writes reach domain validation instead of an MFA prompt.
    await http().patch('/v1/admin/reports/R-0000000000').set(as(operator.accessToken)).send({ status: 'invalid' }).expect(400);
    await http().post('/v1/admin/ai/providers/codex/resume').set(as(operator.accessToken)).send({ reason: '' }).expect(400);
    advance(ADMIN_MFA_SESSION_MS);
    await http().get('/v1/admin/flags').set(as(operator.accessToken)).expect(200);
    await flagPatch(operator.accessToken, revision + 2).expect(200);
  });

  it('five wrong codes lock verification for 15 minutes, even for the right code, and the lock is audited', async () => {
    const operator = await admin();
    const secret = await enroll(operator.accessToken);
    advance(ADMIN_MFA_STEP_UP_MS + 1000);
    for (let attempt = 1; attempt <= 4; attempt++)
      expect((await http().post('/v1/admin/mfa/verify').set(as(operator.accessToken)).send({ code: '000000' }).expect(403)).body.code).toMatch(/^MFA_CODE_/);
    expect((await http().post('/v1/admin/mfa/verify').set(as(operator.accessToken)).send({ code: '000000' }).expect(429)).body).toMatchObject({ code: 'MFA_LOCKED' });
    advance(30_000);
    expect((await http().post('/v1/admin/mfa/verify').set(as(operator.accessToken)).send({ code: totp(secret, clock) }).expect(429)).body).toMatchObject({ code: 'MFA_LOCKED' });
    expect(await db.collection('admin_audit').findOne({ action: 'mfa.lock', target: operator.user.id })).toBeTruthy();
    const locked = await db.collection('admin_mfa').findOne({ _id: operator.user.id as never });
    await http().get('/v1/admin/status').set(as(operator.accessToken)).expect(200);
    const revision = (await db.collection('feature_flags').findOne({ _id: 'ragAnswer' as never }))?.revision ?? 0;
    await flagPatch(operator.accessToken, revision).expect(200);
    expect(await db.collection('admin_mfa').findOne({ _id: operator.user.id as never })).toEqual(locked);
    advance(ADMIN_MFA_LOCK_MS);
    await http().post('/v1/admin/mfa/verify').set(as(operator.accessToken)).send({ code: totp(secret, clock) }).expect(200);
  });

  it('logout-all and session revoke drop the verified state; role revoke still wins over MFA', async () => {
    const operator = await admin();
    await enroll(operator.accessToken);
    await http().get('/v1/admin/status').set(as(operator.accessToken)).expect(200);
    await db.collection('users').updateOne({ _id: new Types.ObjectId(operator.user.id) }, { $set: { roles: ['user'] } });
    expect((await http().get('/v1/admin/status').set(as(operator.accessToken)).expect(403)).body).toMatchObject({ code: 'ROLE_FORBIDDEN' });
    await db.collection('users').updateOne({ _id: new Types.ObjectId(operator.user.id) }, { $set: { roles: ['user', 'operator'] } });
    await http().post('/v1/auth/logout-all').set('X-Lens-Client', 'mobile').set(as(operator.accessToken)).expect(201);
    await http().get('/v1/admin/status').set(as(operator.accessToken)).expect(401);
  });

  it('CSRF: the web cookie only works on /v1/auth from the exact admin origin with the custom header; admin routes need the bearer', async () => {
    const operator = await admin();
    const web = (path: string, origin = 'https://admin.lens.example') => http().post('/v1/auth/' + path).set('X-Lens-Client', 'web').set('Origin', origin);
    const login = await web('login').send({ email: operator.user.email, password }).expect(201);
    const cookie = String(login.headers['set-cookie'][0]).split(';')[0];
    // A forged cross-site form cannot set X-Lens-Client; a script on another origin fails the exact-origin check.
    await http().post('/v1/auth/refresh').set('Cookie', cookie).send({}).expect(400);
    await web('refresh', 'https://evil.example').set('Cookie', cookie).send({}).expect(403);
    await web('logout', 'https://evil.example').set('Cookie', cookie).send({}).expect(403);
    // The cookie is never an admin credential: without the in-memory bearer every admin route is 401.
    await http().get('/v1/admin/me').set('Cookie', cookie).expect(401);
    await http().patch('/v1/admin/flags/chat').set('Cookie', cookie).send({ enabled: false, expectedRevision: 0, reason: 'csrf attempt' }).expect(401);
    const cors = await http().options('/v1/admin/flags/chat').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'PATCH');
    expect(cors.headers['access-control-allow-origin']).toBeUndefined();
    await web('refresh').set('Cookie', cookie).send({}).expect(201);
  });

  it('account deletion removes the TOTP secret', async () => {
    const operator = await admin();
    await enroll(operator.accessToken);
    await http().delete('/v1/users/me').set(as(operator.accessToken)).expect(200);
    expect(await db.collection('admin_mfa').findOne({ _id: operator.user.id as never })).toBeNull();
  });
});
