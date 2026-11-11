import type { SessionManager } from './session-manager';
import { AuthFailure } from './session-manager';
import type { AuthApi, OAuthPurpose } from '../api/auth.api';
// Metro web never imports/evaluates the Nitro native module. Web is only a visual preview.
export async function signInWithGoogle(_manager: SessionManager, _api: AuthApi, _purpose: OAuthPurpose = 'login', _remember = true): Promise<{ reauthToken?: string }> {
  throw new AuthFailure(400, 'GOOGLE_ANDROID_ONLY');
}
