import { Platform } from 'react-native';
import { SessionManager, AuthTokens, AuthFailure } from './session-manager';
import type { AuthApi, OAuthPurpose } from '../api/auth.api';
let active = false;
async function nativeToken(nonce: string) {
  if (Platform.OS !== 'android') throw new AuthFailure(400, 'GOOGLE_ANDROID_ONLY');
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (!webClientId || !webClientId.endsWith('.apps.googleusercontent.com')) throw new AuthFailure(503, 'GOOGLE_NOT_CONFIGURED');
  // Lazy load so web preview and missing native builds do not crash at app startup.
  let native: typeof import('react-native-nitro-google-signin');
  // Keep initialization deferred, without a development-only chunk request.
  try { native = require('react-native-nitro-google-signin'); }
  catch { throw new AuthFailure(503, 'GOOGLE_NATIVE_UNAVAILABLE'); }
  try {
    native.GoogleOneTapSignIn.configure({ webClientId, nonce, offlineAccess: false, autoSelectOnSignIn: false });
    await native.GoogleOneTapSignIn.checkPlayServices();
    const result = await native.GoogleOneTapSignIn.presentExplicitSignIn();
    if (result.type === 'cancelled') throw new AuthFailure(400, 'OAUTH_CANCELLED');
    if (result.type === 'noSavedCredentialFound') throw new AuthFailure(503, 'GOOGLE_NO_CREDENTIAL');
    if (result.type !== 'success' || !result.data?.idToken) throw new AuthFailure(401, 'GOOGLE_TOKEN_INVALID');
    return result.data.idToken;
  } catch (cause) {
    if (cause instanceof AuthFailure) throw cause;
    let code = (cause as { code?: string })?.code;
    // Nitro can bridge a Kotlin Throwable as an Error without its custom `code` field.
    // Classify known configuration indicators; never display or log raw provider messages.
    const message = cause instanceof Error ? cause.message : '';
    if (!code && /developer|console is not set up|sha-?1|2840[0-4]|12500|unregistered_on_api_console|caller not whitelisted/i.test(message)) code = 'DEVELOPER_ERROR';
    if (!code && /no credentials? available|no saved credentials?/i.test(message)) code = 'SIGN_IN_REQUIRED';
    const mapped: Record<string, string> = { SIGN_IN_CANCELLED: 'OAUTH_CANCELLED', IN_PROGRESS: 'GOOGLE_IN_PROGRESS',
      DEVELOPER_ERROR: 'GOOGLE_CONFIG_INVALID', PLAY_SERVICES_NOT_AVAILABLE: 'GOOGLE_PLAY_SERVICES_UNAVAILABLE',
      ONE_TAP_START_FAILED: 'GOOGLE_START_FAILED', SIGN_IN_REQUIRED: 'GOOGLE_NO_CREDENTIAL' };
    throw new AuthFailure(503, mapped[code || ''] || 'GOOGLE_UNAVAILABLE');
  } finally {
    // Lens owns its session; next button press must not reuse a provider session silently.
    await native.GoogleOneTapSignIn.signOut().catch(() => undefined);
  }
}
export async function signInWithGoogle(manager: SessionManager, api: AuthApi, purpose: OAuthPurpose = 'login', remember = true): Promise<{ reauthToken?: string }> {
  if (active) throw new AuthFailure(409, 'GOOGLE_IN_PROGRESS');
  active = true;
  try {
    if (purpose === 'login') {
      await manager.completeOAuth(async () => {
        const start = await api.startNativeGoogle(purpose);
        const idToken = await nativeToken(start.nonce);
        return api.completeNativeGoogle<AuthTokens>(start.challengeId, idToken);
      }, remember);
      return {};
    }
    return await manager.authorized(async token => {
      const start = await api.startNativeGoogle(purpose, token);
      const idToken = await nativeToken(start.nonce);
      try { return await api.completeNativeGoogle<{ reauthToken?: string }>(start.challengeId, idToken, token); }
      catch (cause) {
        // Provider errors are not an expired Lens access token: do not re-open the picker on refresh retry.
        if (cause instanceof AuthFailure && cause.status === 401 && cause.code.startsWith('GOOGLE_')) throw new AuthFailure(403, cause.code);
        throw cause;
      }
    });
  } finally { active = false; }
}
