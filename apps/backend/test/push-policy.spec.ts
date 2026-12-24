import 'reflect-metadata';
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { Test, type TestingModule } from '@nestjs/testing';
import { Module } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createConnection, type Connection } from 'mongoose';
import { NotificationInbox } from '../src/features/notifications/notification-inbox.service.js';
import { NotificationsModule } from '../src/features/notifications/notifications.module.js';
import { NotificationsService } from '../src/features/notifications/notifications.service.js';
import { PUSH_DELIVERY } from '../src/features/notifications/adapters/push-delivery.js';
import { User } from '../src/features/users/schemas/user.schema.js';
import { AuthSession } from '../src/features/auth/schemas/auth-session.schema.js';
import { AuthPersistenceModule } from '../src/features/auth/auth-persistence.module.js';
import { SecurityModule } from '../src/features/auth/security/security.module.js';
import { SessionService } from '../src/features/auth/security/session.service.js';

describe('push business policy through DI port', () => {
  const previous = process.env.FCM_ENABLED;
  afterEach(() => { if (previous === undefined) delete process.env.FCM_ENABLED; else process.env.FCM_ENABLED = previous; });
  const device = { token: 'synthetic-token', sessionId: 'synthetic-session', updatedAt: new Date() };
  function fixture(user: any = { pushDevices: [device], authVersion: 7 }, active = true) {
    const users = { findOne: jest.fn(() => ({ select: async () => user })), updateOne: jest.fn(async () => ({})) };
    const sessions = { exists: jest.fn(async () => active) };
    const delivery = { prepare: jest.fn(), sendJobReady: jest.fn<(...args: any[]) => Promise<'sent' | 'invalid-token'>>().mockResolvedValue('sent') };
    return { users, sessions, delivery, service: new NotificationsService(users as any, sessions as any, delivery) };
  }
  it('invalid job/unconfigured do not touch DB or delivery', async () => {
    const f = fixture(); process.env.FCM_ENABLED = 'true';
    await expect(f.service.sendJobReady('u', '../invalid')).rejects.toThrow('INVALID_JOB_ID');
    process.env.FCM_ENABLED = 'false';
    await expect(f.service.sendJobReady('u', 'job-1')).rejects.toMatchObject({ response: { code: 'PUSH_NOT_CONFIGURED' } });
    expect(f.users.findOne).not.toHaveBeenCalled(); expect(f.delivery.prepare).not.toHaveBeenCalled();
  });
  it('inactive/non-opted-in owner, stale device or revoked session cannot send', async () => {
    process.env.FCM_ENABLED = 'true';
    for (const f of [fixture(null), fixture({ pushDevices: [{ ...device, updatedAt: new Date(0) }], authVersion: 7 }), fixture(undefined, false)]) {
      expect(await f.service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 0, retry: false });
      expect(f.delivery.sendJobReady).not.toHaveBeenCalled();
      expect(f.users.findOne).toHaveBeenCalledWith({ _id: 'u', status: 'active', pushEnabled: true });
    }
  });
  it('checks owner/session version before sending and prunes invalid tokens', async () => {
    process.env.FCM_ENABLED = 'true'; const f = fixture();
    f.delivery.sendJobReady.mockResolvedValue('invalid-token');
    expect(await f.service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 0 });
    expect(f.sessions.exists).toHaveBeenCalledWith(expect.objectContaining({ _id: device.sessionId, userId: 'u', authVersion: 7, revokedAt: { $exists: false } }));
    expect(f.users.updateOne).toHaveBeenCalledWith({ _id: 'u' }, { $pull: { pushDevices: { token: device.token } } });
  });
  it('week 5: expired registration and signed-out session are unbound; one device is notified once; a failing device does not stop the others', async () => {
    process.env.FCM_ENABLED = 'true';
    const stale = fixture({ pushDevices: [{ ...device, updatedAt: new Date(0) }], authVersion: 7 });
    await stale.service.sendJobReady('u', 'job-1');
    expect(stale.users.updateOne).toHaveBeenCalledWith({ _id: 'u' }, { $pull: { pushDevices: { token: device.token } } });
    const signedOut = fixture(undefined, false);
    await signedOut.service.sendJobReady('u', 'job-1');
    expect(signedOut.users.updateOne).toHaveBeenCalledWith({ _id: 'u' }, { $pull: { pushDevices: { token: device.token } } });
    const a = { ...device, installationId: 'install-a', token: 'token-a' }, b = { ...device, installationId: 'install-b', token: 'token-b' };
    // Same installation listed twice (token rotation race) plus a second phone.
    const many = fixture({ pushDevices: [a, { ...a, token: 'token-a2' }, b], authVersion: 7 });
    many.delivery.sendJobReady.mockImplementation(async (token: string) => { if (token === 'token-a') throw new Error('fcm 503'); return 'sent'; });
    const first = await many.service.sendJobReady('u', 'job-1');
    expect(first).toMatchObject({ sent: 2, retry: true });
    expect(many.delivery.sendJobReady.mock.calls.map(call => call[0])).toEqual(['token-a', 'token-a2', 'token-b']);
    // Retry with the recorded keys reaches nobody twice.
    many.delivery.sendJobReady.mockClear(); many.delivery.sendJobReady.mockResolvedValue('sent');
    expect(await many.service.sendJobReady('u', 'job-1', first.delivered)).toMatchObject({ sent: 0, retry: false });
    expect(many.delivery.sendJobReady).not.toHaveBeenCalled();
    expect(first.delivered.join()).not.toMatch(/token|install/);
  });
  it('NotificationsModule resolves its production adapter binding', async () => {
    const f = fixture();
    const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
    let connection: Connection | undefined;
    let module: TestingModule | undefined;
    try {
      connection = await createConnection(mongo.getUri()).asPromise();
      @Module({ providers: [
        { provide: getModelToken(User.name), useValue: f.users },
        { provide: getModelToken(AuthSession.name), useValue: f.sessions },
        { provide: getConnectionToken(), useValue: connection },
      ], exports: [getModelToken(User.name), getModelToken(AuthSession.name), getConnectionToken()] })
      class FakePersistence {}
      @Module({ providers: [{ provide: SessionService, useValue: {} }], exports: [SessionService] })
      class FakeSecurity {}
      // Preserve feature wiring and initialize the inbox against real isolated MongoDB.
      module = await Test.createTestingModule({ imports: [NotificationsModule] })
        .overrideModule(AuthPersistenceModule).useModule(FakePersistence)
        .overrideModule(SecurityModule).useModule(FakeSecurity)
        .compile();
      await module.init();
      expect(module.get(PUSH_DELIVERY)).toBeDefined(); expect(module.get(NotificationsService)).toBeDefined();
      await expect(module.get(NotificationInbox).list('synthetic-owner')).resolves.toEqual({ unread: 0, next: null, items: [], zalo: [] });
    } finally { await module?.close(); await connection?.close(); await mongo.stop(); }
  });
});
