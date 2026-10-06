import { AuthFailure, AuthTokens, AuthTransport } from '../services/session-manager';
import type { LoginInput } from '../types/auth.types';
export function createAuthApi(baseUrl: string) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' && !(__DEV__ && url.protocol === 'http:')) throw new Error('AUTH_REQUIRES_HTTPS');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_API_URL');
  const base = baseUrl.replace(/\/$/, '');
  async function post<T>(path: string, body: object, accessToken?: string): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(base + '/v1/auth/' + path, { method: 'POST', credentials: 'omit', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Lens-Client': 'mobile', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
        body: JSON.stringify(body) });
      if (!response.ok) throw new AuthFailure(response.status);
      return await response.json() as T;
    } finally { clearTimeout(timeout); }
  }
  const transport: AuthTransport = {
    login: (input: LoginInput) => post<AuthTokens>('login', input),
    google: idToken => post<AuthTokens>('google', { idToken }),
    refresh: refreshToken => post<AuthTokens>('refresh', { refreshToken }),
    logout: refreshToken => post('logout', { refreshToken }),
  };
  return {
    ...transport,
    register: (input: LoginInput) => post('register', input),
    resendVerification: (email: string) => post('resend-verification', { email }),
    verifyEmail: (token: string) => post('verify-email', { token }),
    forgotPassword: (email: string) => post('forgot-password', { email }),
    resetPassword: (token: string, newPassword: string) => post('reset-password', { token, newPassword }),
    changePassword: (currentPassword: string, newPassword: string, accessToken: string) => post('change-password', { currentPassword, newPassword }, accessToken),
    logoutAll: (accessToken: string) => post('logout-all', {}, accessToken),
  };
}
