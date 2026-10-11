import type { AuthApi } from '../../auth/api/auth.api';
import { signInWithGoogle } from '../../auth/services/google-sign-in';
import { AuthFailure, type SessionManager } from '../../auth/services/session-manager';

export async function deleteOwnAccount(manager: SessionManager, api: AuthApi, hasPassword: boolean, currentPassword: string) {
  const proof: { currentPassword?: string; reauthToken?: string } = hasPassword ? { currentPassword } : await signInWithGoogle(manager, api, 'reauth');
  if (!hasPassword && !proof.reauthToken) throw new AuthFailure(401, 'REAUTH_REQUIRED');
  await manager.authorized(token => api.deleteAccount(proof, token));
  await manager.logout();
}
