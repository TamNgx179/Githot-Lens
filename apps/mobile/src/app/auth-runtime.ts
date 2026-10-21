import { Platform } from 'react-native';
import { createAuthApi } from '../features/auth/api/auth.api';
import { refreshStorage } from '../features/auth/storage/refresh-token.storage';
import { SessionManager } from '../features/auth/services/session-manager';
import { localFeatures } from './local-storage';
const baseUrl = process.env.EXPO_PUBLIC_API_URL;
// Không giả mobile token storage trên web; admin web có cookie transport riêng khi triển khai.
const transport = baseUrl && Platform.OS !== 'web' ? createAuthApi(baseUrl) : null;
export const authApi = transport ? { ...transport, async deleteAccount(...args: Parameters<typeof transport.deleteAccount>) {
  const ownerId = authManager?.getSnapshot().user?.id;
  const epoch = authManager?.sessionEpoch;
  const result = await transport.deleteAccount(...args);
  // Invalidate callbacks first, then drain the shared write lane before local erasure.
  if (authManager?.sessionEpoch === epoch) await authManager?.logout();
  if (ownerId) await localFeatures.deleteOwner(ownerId);
  return result;
} } : null;
export const authManager = authApi ? new SessionManager(refreshStorage, authApi) : null;
