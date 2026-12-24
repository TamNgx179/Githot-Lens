import { jest, describe, it, expect, afterEach } from '@jest/globals';
const send = jest.fn<(...args: any[]) => Promise<string>>();
const getApps = jest.fn(() => [{ name: 'lens-push' }]);
jest.unstable_mockModule('firebase-admin/app', () => ({ getApps, initializeApp: jest.fn(), applicationDefault: jest.fn() }));
jest.unstable_mockModule('firebase-admin/messaging', () => ({ getMessaging: () => ({ send }) }));
const { NotificationsService } = await import('../src/features/notifications/notifications.service.js');
const { FcmPushAdapter } = await import('../src/features/notifications/adapters/fcm-push.adapter.js');
describe('FCM external boundary', () => {
  const previous = process.env.FCM_ENABLED;
  afterEach(() => { if (previous === undefined) delete process.env.FCM_ENABLED; else process.env.FCM_ENABLED = previous; send.mockReset(); });
  const device = { token: 'synthetic-device-token', sessionId: 'synthetic-session', updatedAt: new Date() };
  function service(active = true, language?: string) {
    const pull = jest.fn<(...args: any[]) => Promise<any>>().mockResolvedValue({});
    const users = { findOne: () => ({ select: async () => ({ pushDevices: [{ ...device, language }], authVersion: 1 }) }), updateOne: pull };
    const sessions = { exists: async () => active };
    return { service: new NotificationsService(users as any, sessions as any, new FcmPushAdapter()), pull };
  }
  it('unconfigured fails closed; revoked session sends nothing', async () => {
    process.env.FCM_ENABLED = 'false'; await expect(service().service.sendJobReady('u', 'job-1')).rejects.toMatchObject({ response: { code: 'PUSH_NOT_CONFIGURED' } });
    process.env.FCM_ENABLED = 'true'; expect(await service(false).service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 0, retry: false }); expect(send).not.toHaveBeenCalled();
  });
  it('generic payload only; invalid token pruned; transient failure surfaced', async () => {
    process.env.FCM_ENABLED = 'true'; send.mockResolvedValueOnce('message-id');
    expect(await service().service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 1, retry: false });
    expect(send.mock.calls[0][0].data).toEqual({ kind: 'job-ready', jobId: 'job-1' });
    send.mockResolvedValueOnce('message-id'); expect(await service().service.sendZaloDraft('u', 'a'.repeat(32), 1)).toMatchObject({ sent: 1 });
    expect(send.mock.calls[1][0]).toMatchObject({ data: { kind: 'zalo-draft', draftId: 'a'.repeat(32), count: '1' }, android: { notification: { channelId: 'lens-updates' } } });
    await expect(service().service.sendZaloDraft('u', '../x', 1)).rejects.toThrow('INVALID_DRAFT_ID');
    send.mockRejectedValueOnce({ code: 'messaging/registration-token-not-registered' }); const invalid = service();
    expect(await invalid.service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 0, retry: false }); expect(invalid.pull).toHaveBeenCalled();
    send.mockRejectedValueOnce({ code: 'messaging/internal-error' }); expect(await service().service.sendJobReady('u', 'job-1')).toMatchObject({ sent: 0, retry: true });
    expect(send.mock.calls.at(-1)![0].android).toMatchObject({ collapseKey: 'job-job-1', notification: { tag: 'job-1' } });
  });
  it('writes each notification in the language of the app; older apps keep what they had', async () => {
    process.env.FCM_ENABLED = 'true'; send.mockResolvedValue('message-id'); const draft = 'a'.repeat(32), body = () => send.mock.calls.at(-1)![0].notification.body;
    for (const [language, job, one, many, confirmed] of [['vi', /^Kết quả/, /^Có bản nháp/, /^Có 3 bản nháp/, /^Bạn đã xác nhận/], ['en', /^Your result/, /^New draft event/, /^3 new draft events/, /^You confirmed/], [undefined, /^Your result/, /^Có bản nháp/, /^Có 3 bản nháp/, /^Bạn đã xác nhận/]] as const) {
      const { service: target } = service(true, language);
      await target.sendJobReady('u', 'job-1'); expect(body()).toMatch(job); await target.sendZaloDraft('u', draft, 1); expect(body()).toMatch(one);
      await target.sendZaloDraft('u', draft, 3); expect(body()).toMatch(many); await target.sendZaloDraft('u', draft, 1, [], true); expect(body()).toMatch(confirmed);
    }
  });
  it('provider initialization failure stays sanitized and does not send', async () => {
    process.env.FCM_ENABLED = 'true';
    getApps.mockImplementationOnce(() => { throw new Error('synthetic provider failure'); });
    await expect(service().service.sendJobReady('u', 'job-1')).rejects.toMatchObject({ response: { code: 'PUSH_NOT_CONFIGURED' } });
    expect(send).not.toHaveBeenCalled();
  });
});
