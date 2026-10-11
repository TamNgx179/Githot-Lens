import { deleteOwnAccount } from '../services/delete-account';
import { signInWithGoogle } from '../../auth/services/google-sign-in';
import type { AuthApi } from '../../auth/api/auth.api';
import type { SessionManager } from '../../auth/services/session-manager';
jest.mock('../../auth/services/google-sign-in', () => ({ signInWithGoogle: jest.fn() }));
function setup() {
  const api = { deleteAccount: jest.fn().mockResolvedValue({ ok: true }) } as unknown as AuthApi;
  const manager = { authorized: jest.fn(fn => fn('access')), logout: jest.fn().mockResolvedValue(undefined) } as unknown as SessionManager;
  return { api, manager };
}
beforeEach(() => jest.clearAllMocks());
it('Google deletion obtains a fresh proof before DELETE and clears session after success', async () => {
  const { api, manager } = setup();
  (signInWithGoogle as jest.Mock).mockResolvedValue({ reauthToken: 'proof' });
  await deleteOwnAccount(manager, api, false, '');
  expect(signInWithGoogle).toHaveBeenCalledWith(manager, api, 'reauth');
  expect(api.deleteAccount).toHaveBeenCalledWith({ reauthToken: 'proof' }, 'access');
  expect(manager.logout).toHaveBeenCalledTimes(1);
});
it.each(['cancelled', 'missing-proof'])('does not delete or logout for %s', async reason => {
  const { api, manager } = setup();
  if (reason === 'cancelled') (signInWithGoogle as jest.Mock).mockRejectedValue(new Error('OAUTH_CANCELLED'));
  else (signInWithGoogle as jest.Mock).mockResolvedValue({});
  await expect(deleteOwnAccount(manager, api, false, '')).rejects.toThrow();
  expect(api.deleteAccount).not.toHaveBeenCalled(); expect(manager.logout).not.toHaveBeenCalled();
});
it('password account never opens Google; server failure preserves the session', async () => {
  const { api, manager } = setup();
  (api.deleteAccount as jest.Mock).mockRejectedValue(new Error('NETWORK'));
  await expect(deleteOwnAccount(manager, api, true, 'synthetic')).rejects.toThrow('NETWORK');
  expect(api.deleteAccount).toHaveBeenCalledWith({ currentPassword: 'synthetic' }, 'access');
  expect(signInWithGoogle).not.toHaveBeenCalled(); expect(manager.logout).not.toHaveBeenCalled();
});
