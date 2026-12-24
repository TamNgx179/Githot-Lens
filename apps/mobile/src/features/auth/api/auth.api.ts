import { AuthFailure, AuthTokens, AuthTransport } from '../services/session-manager';
import type { LoginInput, UserProfile } from '../types/auth.types';
import { createHttpClient } from '../../../shared/api/http-client';
export type OAuthPurpose = 'login' | 'link' | 'reauth';
export function createAuthApi(baseUrl: string) {
  const call = createHttpClient(baseUrl, (status, code) => new AuthFailure(status, code), 'AUTH_REQUEST_FAILED');
  const post = <T>(path: string, body: object, token?: string) => call<T>('auth/' + path, 'POST', body, token);
  const transport: AuthTransport = {
    login: (input: LoginInput) => post<AuthTokens>('login', input), google: idToken => post<AuthTokens>('google', { idToken }),
    refresh: refreshToken => post<AuthTokens>('refresh', { refreshToken }), logout: refreshToken => post('logout', { refreshToken }),
  };
  return {
    ...transport,
    startNativeGoogle: (purpose: OAuthPurpose, token?: string) => post<{ challengeId: string; nonce: string; expiresIn: number }>('google/native/start', { purpose }, token),
    completeNativeGoogle: <T>(challengeId: string, idToken: string, token?: string) => post<T>('google/native', { challengeId, idToken }, token),
    register: (input: LoginInput) => post<AuthTokens>('register', input), resendVerification: (email: string) => post('resend-verification', { email }),
    verifyEmail: (token: string) => post('verify-email', { token }), forgotPassword: (email: string) => post('forgot-password', { email }),
    resetPassword: (token: string, newPassword: string) => post('reset-password', { token, newPassword }),
    changePassword: (body: { currentPassword?: string; reauthToken?: string; newPassword: string }, token: string) => post('change-password', body, token),
    logoutAll: (token: string) => post('logout-all', {}, token), me: (token: string) => call<UserProfile>('users/me', 'GET', undefined, token),
    updateProfile: (body: { displayName?: string; phone?: string; address?: string; avatar?: string; pushEnabled?: boolean }, token: string) => call<UserProfile>('users/me', 'PATCH', body, token),
    registerPush: (body: { installationId: string; token: string; language?: 'en' | 'vi' }, token: string) => call<{ enabled: boolean }>('notifications/devices', 'POST', body, token),
    removePush: (installationId: string, token: string) => call('notifications/devices', 'DELETE', { installationId }, token),
    deleteAccount: (body: { currentPassword?: string; reauthToken?: string }, token: string) => call('users/me', 'DELETE', body, token),
    startGoogle: (challenge: string, purpose: OAuthPurpose, token?: string) => post<{ authorizationUrl: string; state: string; redirectUri: string }>('google/start', { challenge, purpose }, token),
    exchangeGoogle: <T>(code: string, verifier: string, token?: string) => post<T>('google/exchange', { code, verifier }, token),
  };
}
export type AuthApi = ReturnType<typeof createAuthApi>;
