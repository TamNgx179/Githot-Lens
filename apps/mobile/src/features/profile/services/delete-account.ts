import type { AuthApi } from '../../auth/api/auth.api';
import { AuthFailure, StaleSessionError, type SessionManager } from '../../auth/services/session-manager';

export type AccountCleanupReceipt = { id: string; state: 'pending' | 'complete' };
export type AccountDeletionOutcome = { serverConfirmed: true; stale: boolean; sessionCleared: boolean; localDataCleared: boolean; serverCleanup?: AccountCleanupReceipt };
/** Acknowledged server deletion is never reclassified as an unsuccessful DELETE. */
export class AccountCleanupError extends Error {
  constructor(readonly outcome: AccountDeletionOutcome, readonly canReport: () => boolean) { super('ACCOUNT_LOCAL_CLEANUP_PENDING'); }
}

export async function deleteOwnAccount(manager: SessionManager, api: AuthApi, hasPassword: boolean, currentPassword: string,
  onConfirmed: ((cleanup?: AccountCleanupReceipt) => void) | undefined, cleanupOwner: (ownerId: string) => Promise<void>): Promise<AccountDeletionOutcome> {
  const ownerId = manager.getSnapshot().user?.id, epoch = manager.sessionEpoch;
  if (!ownerId) throw new AuthFailure(401, 'AUTH_REQUIRED');
  const current = () => manager.sessionEpoch === epoch && manager.getSnapshot().user?.id === ownerId;
  const proof = {};
  let acknowledged = false;
  let serverCleanup: AccountCleanupReceipt | undefined;
  try {
    await manager.authorized(async token => {
      const receipt = await api.deleteAccount(proof, token);
      if (!receipt || typeof receipt !== 'object' || (receipt as { ok?: unknown }).ok !== true)
        throw new AuthFailure(502, 'ACCOUNT_DELETE_UNCONFIRMED');
      acknowledged = true;
      const cleanup = (receipt as { cleanup?: AccountCleanupReceipt }).cleanup;
      if (cleanup && /^[a-f0-9]{64}$/.test(cleanup.id) && ['pending', 'complete'].includes(cleanup.state)) serverCleanup = cleanup;
      return receipt;
    });
  } catch (error) {
    if (!acknowledged) {
      if (!current()) throw new StaleSessionError();
      throw error;
    }
    // A real server acknowledgement can arrive after logout/new login. It authorizes
    // old-owner cleanup, never navigation, notification or logout of the new session.
  }
  const stale = !current();
  if (!stale) { try { if (serverCleanup) onConfirmed?.(serverCleanup); else onConfirmed?.(); } catch { /* Presentation must not prevent acknowledged cleanup. */ } }
  let sessionCleared = stale, localDataCleared = false;
  if (current()) {
    try { await manager.logout(); sessionCleared = true; } catch { sessionCleared = false; }
  }
  const sameOwnerNewSession = () => manager.getSnapshot().user?.id === ownerId && manager.sessionEpoch !== epoch;
  if (!sameOwnerNewSession()) {
    try { await cleanupOwner(ownerId); localDataCleared = true; } catch { localDataCleared = false; }
  }
  const outcome: AccountDeletionOutcome = { serverConfirmed: true, stale, sessionCleared, localDataCleared, ...(serverCleanup ? { serverCleanup } : {}) };
  if (!sessionCleared || !localDataCleared) throw new AccountCleanupError(outcome,
    () => !stale && manager.sessionEpoch === epoch + 1 && manager.getSnapshot().user === null);
  return outcome;
}
