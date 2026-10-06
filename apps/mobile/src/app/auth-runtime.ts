import { Platform } from 'react-native';
import { createAuthApi } from '../features/auth/api/auth.api';
import { refreshStorage } from '../features/auth/repositories/refresh-token.storage';
import { SessionManager } from '../features/auth/services/session-manager';
const baseUrl = process.env.EXPO_PUBLIC_API_URL;
// Không giả mobile token storage trên web; admin web có cookie transport riêng khi triển khai.
export const authManager = baseUrl && Platform.OS !== 'web' ? new SessionManager(refreshStorage, createAuthApi(baseUrl)) : null;
