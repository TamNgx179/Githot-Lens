import { Platform } from 'react-native';
import { createAuthApi } from '../features/auth/api/auth.api';
import { refreshStorage } from '../features/auth/storage/refresh-token.storage';
import { SessionManager } from '../features/auth/services/session-manager';
import { localFeatures } from './local-storage';
import { createAccountActions } from './account-actions';
const baseUrl = process.env.EXPO_PUBLIC_API_URL;
// Không giả mobile token storage trên web; admin web có cookie transport riêng khi triển khai.
const transport = baseUrl && Platform.OS !== 'web' ? createAuthApi(baseUrl) : null;
export const authApi = transport;
export const authManager = authApi ? new SessionManager(refreshStorage, authApi, Date.now, true) : null;
export const accountActions = authApi && authManager
  ? createAccountActions(authManager, authApi, ownerId => localFeatures.deleteOwner(ownerId)) : null;
