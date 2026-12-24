import { PushController, type PushBackend, type PushPermission, type PushPlatform } from '../services/push-controller';
import { pushStateMessage } from '../services/push-copy';
import type { UserProfile } from '../../auth/types/auth.types';

const profile = (pushEnabled: boolean): UserProfile => ({ id: 'u1', email: 'synthetic@example.test', roles: ['user'] as UserProfile['roles'], emailVerified: true, pushEnabled });

function fixture(options: { supported?: boolean; permission?: PushPermission; afterRequest?: PushPermission; serverEnabled?: boolean; installation?: string | null } = {}) {
  let permission = options.permission ?? { granted: false, canAskAgain: true };
  let installation = options.installation === undefined ? null : options.installation;
  const calls: string[] = [];
  const platform: PushPlatform = {
    supported: () => options.supported ?? true,
    ensureChannel: jest.fn(async () => { calls.push('channel'); }),
    getPermission: jest.fn(async () => permission),
    requestPermission: jest.fn(async () => { calls.push('request'); permission = options.afterRequest ?? { granted: true, canAskAgain: true }; return permission; }),
    deviceToken: jest.fn(async () => 'synthetic-fcm-token-0123456789'),
    installationId: jest.fn(async (create: boolean) => { if (!installation && create) installation = 'install-0123456789abcdef'; return installation; }),
  };
  const backend = {
    register: jest.fn(async (_device: { installationId: string; token: string }) => { calls.push('register'); return { enabled: options.serverEnabled ?? true }; }),
    remove: jest.fn(async (_id: string) => { calls.push('remove'); }),
    setPreference: jest.fn(async (enabled: boolean) => { calls.push(`pref:${enabled}`); return profile(enabled); }),
  } satisfies PushBackend;
  return { controller: new PushController(platform, backend), platform, backend, calls };
}

describe('PushController', () => {
  it('asks for permission, registers the device, then saves the preference', async () => {
    const f = fixture();
    const result = await f.controller.enable();
    expect(result.state).toBe('on');
    expect(result.profile?.pushEnabled).toBe(true);
    expect(f.calls).toEqual(['channel', 'request', 'register', 'pref:true']);
    expect(f.backend.register).toHaveBeenCalledWith({ installationId: 'install-0123456789abcdef', token: 'synthetic-fcm-token-0123456789' });
  });

  it('sends the app language when registering and refreshing', async () => {
    const f = fixture({ permission: { granted: true, canAskAgain: true } });
    await f.controller.enable('vi'); expect(f.backend.register).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'vi' }));
    await f.controller.refresh(true, undefined, 'en'); expect(f.backend.register).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }));
  });

  it('denied this time vs blocked forever: no token, no registration, no preference change', async () => {
    const denied = fixture({ afterRequest: { granted: false, canAskAgain: true } });
    expect(await denied.controller.enable()).toEqual({ state: 'denied' });
    const blockedAfterPrompt = fixture({ afterRequest: { granted: false, canAskAgain: false } });
    expect(await blockedAfterPrompt.controller.enable()).toEqual({ state: 'blocked' });
    const blocked = fixture({ permission: { granted: false, canAskAgain: false } });
    expect(await blocked.controller.enable()).toEqual({ state: 'blocked' });
    expect(blocked.platform.requestPermission).not.toHaveBeenCalled();
    for (const f of [denied, blockedAfterPrompt, blocked]) {
      expect(f.platform.deviceToken).not.toHaveBeenCalled();
      expect(f.backend.register).not.toHaveBeenCalled();
      expect(f.backend.setPreference).not.toHaveBeenCalled();
    }
  });

  it('server without FCM: unregisters and does not claim notifications are on', async () => {
    const f = fixture({ permission: { granted: true, canAskAgain: true }, serverEnabled: false });
    expect(await f.controller.enable()).toEqual({ state: 'unconfigured' });
    expect(f.calls).toEqual(['channel', 'register', 'remove']);
    expect(f.backend.setPreference).not.toHaveBeenCalled();
  });

  it('rolls back the device binding when saving the preference fails', async () => {
    const f = fixture({ permission: { granted: true, canAskAgain: true } });
    f.backend.setPreference.mockRejectedValueOnce(new Error('offline'));
    await expect(f.controller.enable()).rejects.toThrow('offline');
    expect(f.calls).toEqual(['channel', 'register', 'remove']);
    expect(f.backend.setPreference).toHaveBeenCalledWith(true);
  });

  it('unsupported platform never touches permission or network', async () => {
    const f = fixture({ supported: false });
    expect(await f.controller.enable()).toEqual({ state: 'unsupported' });
    expect(await f.controller.state(true)).toBe('unsupported');
    expect(await f.controller.refresh(true)).toBe(false);
    expect(f.platform.getPermission).not.toHaveBeenCalled();
    expect(f.backend.register).not.toHaveBeenCalled();
  });

  it('disable turns the preference off before removing the device, even if removal fails', async () => {
    const f = fixture({ installation: 'install-0123456789abcdef' });
    f.backend.remove.mockRejectedValueOnce(new Error('offline'));
    const result = await f.controller.disable();
    expect(result).toEqual({ state: 'off', profile: profile(false) });
    expect(f.calls).toEqual(['pref:false']);
    expect(f.backend.remove).toHaveBeenCalledWith('install-0123456789abcdef');
    expect(f.backend.setPreference.mock.invocationCallOrder[0]).toBeLessThan(f.backend.remove.mock.invocationCallOrder[0]);
  });

  it('sign-out removal without an installation id is a no-op', async () => {
    const f = fixture();
    await f.controller.removeDevice();
    expect(f.backend.remove).not.toHaveBeenCalled();
    expect(f.platform.installationId).toHaveBeenCalledWith(false);
  });

  it('refresh re-registers only for opted-in users who still grant permission', async () => {
    expect(await fixture({ permission: { granted: true, canAskAgain: true } }).controller.refresh(false)).toBe(false);
    const revoked = fixture({ permission: { granted: false, canAskAgain: true } });
    expect(await revoked.controller.refresh(true)).toBe(false);
    expect(revoked.backend.register).not.toHaveBeenCalled();
    const active = fixture({ permission: { granted: true, canAskAgain: true } });
    expect(await active.controller.refresh(true, 'rotated-fcm-token-0123456789')).toBe(true);
    expect(active.backend.register).toHaveBeenCalledWith({ installationId: 'install-0123456789abcdef', token: 'rotated-fcm-token-0123456789' });
  });

  it('derives the displayed state from preference and OS permission', async () => {
    expect(await fixture({ permission: { granted: true, canAskAgain: true } }).controller.state(true)).toBe('on');
    expect(await fixture({ permission: { granted: true, canAskAgain: true } }).controller.state(false)).toBe('off');
    expect(await fixture({ permission: { granted: false, canAskAgain: false } }).controller.state(true)).toBe('blocked');
  });

  it('has bilingual copy for every non-trivial state', () => {
    const t = (en: string, vi: string) => `${en}|${vi}`;
    for (const state of ['denied', 'blocked', 'unconfigured', 'unsupported'] as const) expect(pushStateMessage(state, t)).toMatch(/.+\|.+/);
    expect(pushStateMessage('on', t)).toBeNull();
    expect(pushStateMessage('off', t)).toBeNull();
  });
});
