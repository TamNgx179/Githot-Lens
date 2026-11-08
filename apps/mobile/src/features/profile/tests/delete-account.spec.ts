import { deleteOwnAccount } from '../services/delete-account';
import { signInWithGoogle } from '../../auth/services/google-sign-in';
import type { AuthApi } from '../../auth/api/auth.api';
import type { SessionManager } from '../../auth/services/session-manager';
jest.mock('../../auth/services/google-sign-in', () => ({ signInWithGoogle: jest.fn() }));
function setup() {
  const api = { deleteAccount: jest.fn().mockResolvedValue({ ok: true }) } as unknown as AuthApi;
  const manager = { getSnapshot: () => ({ user: { id: 'owner' } }), sessionEpoch: 1, authorized: jest.fn(fn => fn('access')), logout: jest.fn().mockResolvedValue(undefined) } as unknown as SessionManager;
  return { api, manager };
}
beforeEach(() => jest.clearAllMocks());
it('Google-only deletion uses the Lens session and never opens Google authentication', async () => {
  const { api, manager } = setup();
  await deleteOwnAccount(manager, api, false, '', undefined, async () => {});
  expect(signInWithGoogle).not.toHaveBeenCalled();
  expect(api.deleteAccount).toHaveBeenCalledWith({}, 'access');
  expect(manager.logout).toHaveBeenCalledTimes(1);
});
it.each(['NETWORK', 'SESSION_INVALID'])('Google-only deletion failure %s preserves the session', async reason => {
  const { api, manager } = setup();
  (api.deleteAccount as jest.Mock).mockRejectedValue(new Error(reason));
  await expect(deleteOwnAccount(manager, api, false, '', undefined, async () => {})).rejects.toThrow(reason);
  expect(api.deleteAccount).toHaveBeenCalledTimes(1); expect(manager.logout).not.toHaveBeenCalled();
  expect(signInWithGoogle).not.toHaveBeenCalled();
});
it('password account never opens Google; server failure preserves the session', async () => {
  const { api, manager } = setup();
  (api.deleteAccount as jest.Mock).mockRejectedValue(new Error('NETWORK'));
  await expect(deleteOwnAccount(manager, api, true, 'synthetic', undefined, async () => {})).rejects.toThrow('NETWORK');
  expect(api.deleteAccount).toHaveBeenCalledWith({ currentPassword: 'synthetic' }, 'access');
  expect(signInWithGoogle).not.toHaveBeenCalled(); expect(manager.logout).not.toHaveBeenCalled();
});
