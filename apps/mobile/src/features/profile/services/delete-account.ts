import type { AuthApi } from '../../auth/api/auth.api';
import type { SessionManager } from '../../auth/services/session-manager';

export async function deleteOwnAccount(manager: SessionManager, api: AuthApi, hasPassword: boolean, currentPassword: string, onConfirmed?: () => void) {
  const proof = hasPassword ? { currentPassword } : {};
  await manager.authorized(token => api.deleteAccount(proof, token));
  onConfirmed?.();
  await manager.logout();
}
