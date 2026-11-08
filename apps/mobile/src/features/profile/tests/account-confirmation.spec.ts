import { changeOwnPassword } from '../services/change-password';
import { deleteOwnAccount } from '../services/delete-account';
import { signInWithGoogle } from '../../auth/services/google-sign-in';
import type { AuthApi } from '../../auth/api/auth.api';
import type { SessionManager } from '../../auth/services/session-manager';
jest.mock('../../auth/services/google-sign-in', () => ({ signInWithGoogle: jest.fn() }));

const input = { currentPassword: 'synthetic-current', newPassword: 'synthetic-new-password' };
function setup() {
  const events: string[] = [];
  const api = { deleteAccount: jest.fn(async () => { events.push('server'); return { ok: true }; }), changePassword: jest.fn(async () => { events.push('server'); }) } as unknown as AuthApi;
  const manager = { getSnapshot: () => ({ user: { id: 'owner' } }), sessionEpoch: 1, authorized: jest.fn(async fn => fn('synthetic-access')), logout: jest.fn(async () => { events.push('logout'); }) } as unknown as SessionManager;
  const confirmed = jest.fn(() => { events.push('notice'); });
  return { api, manager, confirmed, events };
}
beforeEach(() => jest.clearAllMocks());
it.each(['password', 'delete'])('%s announces confirmed success before auth navigation can unmount the dialog', async action => {
  const { api, manager, confirmed, events } = setup();
  if (action === 'password') await changeOwnPassword(manager, api, input, confirmed);
  else await deleteOwnAccount(manager, api, true, input.currentPassword, confirmed, async () => {});
  expect(events).toEqual(['server', 'notice', 'logout']); expect(confirmed).toHaveBeenCalledTimes(1);
});
it.each(['password', 'delete'])('%s does not announce or logout when the server rejects or connection fails', async action => {
  const { api, manager, confirmed } = setup();
  const method = action === 'password' ? api.changePassword : api.deleteAccount;
  (method as jest.Mock).mockRejectedValue(new Error('NETWORK'));
  const operation = action === 'password' ? changeOwnPassword(manager, api, input, confirmed) : deleteOwnAccount(manager, api, true, input.currentPassword, confirmed, async () => {});
  await expect(operation).rejects.toThrow('NETWORK');
  expect(confirmed).not.toHaveBeenCalled(); expect(manager.logout).not.toHaveBeenCalled(); expect(method).toHaveBeenCalledTimes(1);
});
it.each(['password', 'delete'])('%s retains confirmed outcome when local logout cleanup fails', async action => {
  const { api, manager, confirmed } = setup(); (manager.logout as jest.Mock).mockRejectedValue(new Error('STORAGE'));
  const operation = action === 'password' ? changeOwnPassword(manager, api, input, confirmed) : deleteOwnAccount(manager, api, true, input.currentPassword, confirmed, async () => {});
  await expect(operation).rejects.toThrow(action === 'delete' ? 'ACCOUNT_LOCAL_CLEANUP_PENDING' : 'STORAGE'); expect(confirmed).toHaveBeenCalledTimes(1);
  expect(action === 'password' ? api.changePassword : api.deleteAccount).toHaveBeenCalledTimes(1);
});
it('Google-only deletion confirms and announces without invoking Google sign-in', async () => {
  const { api, manager, confirmed, events } = setup();
  await deleteOwnAccount(manager, api, false, '', confirmed, async () => {});
  expect(signInWithGoogle).not.toHaveBeenCalled(); expect(api.deleteAccount).toHaveBeenCalledWith({}, 'synthetic-access');
  expect(events).toEqual(['server', 'notice', 'logout']);
});
it('Google-only DELETE failure never announces success or retries', async () => {
  const { api, manager, confirmed } = setup(); (api.deleteAccount as jest.Mock).mockRejectedValue(new Error('NETWORK'));
  await expect(deleteOwnAccount(manager, api, false, '', confirmed, async () => {})).rejects.toThrow('NETWORK');
  expect(confirmed).not.toHaveBeenCalled(); expect(manager.logout).not.toHaveBeenCalled();
  expect(api.deleteAccount).toHaveBeenCalledTimes(1); expect(signInWithGoogle).not.toHaveBeenCalled();
});
