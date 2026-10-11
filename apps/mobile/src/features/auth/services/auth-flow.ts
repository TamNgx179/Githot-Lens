import { AuthFailure } from './session-manager';
export function showAuthenticatedHome(status: string, user: { id: string } | null, hasPendingEmailAction = false) {
  return status === 'signed-in' && Boolean(user) && !hasPendingEmailAction;
}
export type AuthAction = { purpose: 'verify-email' | 'reset-password'; token: string };
export function readAuthAction(link: string): AuthAction | null {
  try {
    const url = new URL(link);
    if (url.protocol !== 'githotlens:' || url.hostname !== 'auth' || url.pathname !== '/action') return null;
    const params = new URLSearchParams(url.hash.slice(1)), purpose = params.get('purpose'), token = params.get('token');
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) || !['verify-email', 'reset-password'].includes(purpose || '')) return null;
    return { purpose: purpose as AuthAction['purpose'], token };
  } catch { return null; }
}
export function readOAuthReturn(link: string, expectedState: string) {
  const url = new URL(link);
  if (url.protocol !== 'githotlens:' || url.hostname !== 'auth' || url.pathname !== '/google' || url.searchParams.get('state') !== expectedState) throw new AuthFailure(400, 'OAUTH_STATE_INVALID');
  const error = url.searchParams.get('error');
  if (error) throw new AuthFailure(400, error);
  const code = url.searchParams.get('code');
  if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new AuthFailure(400, 'OAUTH_EXCHANGE_INVALID');
  return code;
}
export type AuthField = 'email' | 'password' | 'confirm' | 'current';
export type AuthFieldErrors = Partial<Record<AuthField, string>>;
export function validateAuthFields(mode: string, email: string, password: string, confirmation: string): AuthFieldErrors {
  const errors: AuthFieldErrors = {};
  if (['login', 'register', 'forgot', 'verify'].includes(mode)) {
    if (!email.trim()) errors.email = 'Enter your email address.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.trim().length > 254) errors.email = 'Enter a valid email address.';
  }
  if (mode === 'login' && !password) errors.password = 'Enter your password.';
  if (['register', 'reset', 'change'].includes(mode)) {
    if (password.length < 8) errors.password = 'Use at least 8 characters.';
    else if (password.length > 128) errors.password = 'Password is too long.';
    if (!confirmation) errors.confirm = 'Confirm your password.';
    else if (password !== confirmation) errors.confirm = 'Your passwords do not match.';
  }
  return errors;
}
// Compatibility for callers that only need the first validation message.
export function validateFields(mode: string, email: string, password: string, confirmation: string) {
  return Object.values(validateAuthFields(mode, email, password, confirmation))[0] ?? null;
}
export function authFieldErrors(error: unknown): AuthFieldErrors {
  if (!(error instanceof AuthFailure)) return {};
  if (error.code === 'LOGIN_INVALID') return { email: authMessage(error), password: authMessage(error) };
  if (error.code === 'ACCOUNT_EXISTS') return { email: authMessage(error) };
  if (error.code === 'PASSWORD_INVALID') return { current: authMessage(error) };
  return {};
}
export function authMessage(error: unknown) {
  const messages: Record<string, string> = {
    LOGIN_INVALID: 'Check your email and password.', ACCOUNT_EXISTS: 'This email already has an account. Log in or reset your password.', LINK_INVALID: 'This link is invalid, expired or already used. Request a new email.',
    GOOGLE_NOT_CONFIGURED: 'Google sign-in is not configured yet. You can use email instead.', OAUTH_CANCELLED: 'Google sign-in was cancelled.',
    GOOGLE_ANDROID_ONLY: 'Google sign-in is available in the Android app. This browser is a preview.',
    GOOGLE_NATIVE_UNAVAILABLE: 'Install a new Android development build to use Google sign-in.',
    GOOGLE_IN_PROGRESS: 'Google sign-in is already in progress.', GOOGLE_CONFIG_INVALID: 'Google sign-in configuration is invalid. You can use email instead.',
    GOOGLE_PLAY_SERVICES_UNAVAILABLE: 'Google Play Services is missing or outdated. Update it or use email.',
    GOOGLE_NO_CREDENTIAL: 'Add a Google account in Android Settings, then try again.',
    GOOGLE_START_FAILED: 'Google could not open sign-in. Check your Google account, Play Services and the Android OAuth package/SHA-1.',
    GOOGLE_TOKEN_INVALID: 'Google could not verify this sign-in. Please start again.', GOOGLE_CHALLENGE_INVALID: 'This sign-in attempt has expired or was already used. Please start again.',
    ACCOUNT_LINK_REQUIRED: 'This email already has an account. Sign in with your password, then link Google in your account settings.',
    ACCOUNT_LINK_CONFLICT: 'Choose the Google account with the same email as your Lens account.',
    GOOGLE_IDENTITY_MISMATCH: 'Choose the Google account already linked to Lens.', GOOGLE_UNAVAILABLE: 'Unable to connect to Google. Start again.',
    OAUTH_STATE_INVALID: 'This Google sign-in attempt is invalid or expired. Start again.', OAUTH_EXCHANGE_INVALID: 'This sign-in code is expired or already used. Start again.',
    AUTH_RATE_LIMIT: 'Too many requests. Please try again later.', REAUTH_REQUIRED: 'Verify your identity again to continue.',
    PASSWORD_INVALID: 'Your current password is incorrect.', SESSION_INVALID: 'Your session has expired. Please sign in again.',
  };
  if (error instanceof AuthFailure) return messages[error.code] || (error.status === 429 ? messages.AUTH_RATE_LIMIT : 'Unable to complete this request. Please try again.');
  if (error instanceof Error && error.message === 'API_NOT_CONFIGURED') return 'The API is not configured. You are viewing a UI preview.';
  if (error instanceof Error && error.message === 'LOGOUT_REQUIRED') return 'Restore or clear your current session before signing in to another account.';
  return 'Unable to connect. Check your connection and try again; your request has not been confirmed.';
}
