import type { AuthApi } from '../../auth/api/auth.api';
import type { SessionManager } from '../../auth/services/session-manager';

export async function changeOwnPassword(manager: SessionManager, api: AuthApi,
  input: { currentPassword: string; newPassword: string }, onConfirmed: () => void) {
  await manager.authorized(token => api.changePassword(input, token));
  onConfirmed();
  await manager.logout();
}
