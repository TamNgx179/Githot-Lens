import 'reflect-metadata';
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { Module } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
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
      expect(await f.service.sendJobReady('u', 'job-1')).toEqual({ sent: 0 });
      expect(f.delivery.sendJobReady).not.toHaveBeenCalled();
      expect(f.users.findOne).toHaveBeenCalledWith({ _id: 'u', status: 'active', pushEnabled: true });
    }
  });
  it('checks owner/session version before sending and prunes invalid tokens', async () => {
    process.env.FCM_ENABLED = 'true'; const f = fixture();
    f.delivery.sendJobReady.mockResolvedValue('invalid-token');
    expect(await f.service.sendJobReady('u', 'job-1')).toEqual({ sent: 0 });
    expect(f.sessions.exists).toHaveBeenCalledWith(expect.objectContaining({ _id: device.sessionId, userId: 'u', authVersion: 7, revokedAt: { $exists: false } }));
    expect(f.users.updateOne).toHaveBeenCalledWith({ _id: 'u' }, { $pull: { pushDevices: { token: device.token } } });
  });
  it('NotificationsModule resolves its production adapter binding', async () => {
    const f = fixture();
    @Module({ providers: [
      { provide: getModelToken(User.name), useValue: f.users },
      { provide: getModelToken(AuthSession.name), useValue: f.sessions },
    ], exports: [getModelToken(User.name), getModelToken(AuthSession.name)] })
    class FakePersistence {}
    @Module({ providers: [{ provide: SessionService, useValue: {} }], exports: [SessionService] })
    class FakeSecurity {}
    // Only external persistence/security boundaries replaced; actual feature wiring retained.
    const module = await Test.createTestingModule({ imports: [NotificationsModule] })
      .overrideModule(AuthPersistenceModule).useModule(FakePersistence)
      .overrideModule(SecurityModule).useModule(FakeSecurity)
      .compile();
    try { expect(module.get(PUSH_DELIVERY)).toBeDefined(); expect(module.get(NotificationsService)).toBeDefined(); }
    finally { await module.close(); }
  });
});
