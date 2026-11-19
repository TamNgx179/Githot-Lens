import type { AuthApi } from '../features/auth/api/auth.api';
import { AuthFailure, type SessionManager } from '../features/auth/services/session-manager';
import { deleteOwnAccount, type AccountCleanupReceipt } from '../features/profile/services/delete-account';

/** One root-owned action for Profile and the backup Auth screen. The API stays network-only. */
export function createAccountActions(manager: SessionManager, api: AuthApi, cleanupOwner: (ownerId: string) => Promise<void>) {
  let deleting = false;
  return {
    async deleteAccount(input: { hasPassword: boolean; currentPassword: string }, onConfirmed?: (cleanup?: AccountCleanupReceipt) => void) {
      if (deleting) throw new AuthFailure(409, 'ACCOUNT_ACTION_IN_PROGRESS');
      deleting = true;
      try { return await deleteOwnAccount(manager, api, input.hasPassword, input.currentPassword, onConfirmed, cleanupOwner); }
      finally { deleting = false; }
    },
  };
}
