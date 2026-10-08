jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('react-native-nitro-google-signin', () => ({ GoogleOneTapSignIn: {
  configure: jest.fn(), checkPlayServices: jest.fn(async () => true),
  presentExplicitSignIn: jest.fn(), signOut: jest.fn(async () => undefined),
} }));
import { Platform } from 'react-native';
import { GoogleOneTapSignIn } from 'react-native-nitro-google-signin';
import { signInWithGoogle } from '../services/google-sign-in';
import type { AuthApi } from '../api/auth.api';
import { SessionManager } from '../services/session-manager';
const nonce = 'a'.repeat(64), challengeId = 'c'.repeat(43);
function setup() {
  const api = { startNativeGoogle: jest.fn(async () => ({ nonce, challengeId })), completeNativeGoogle: jest.fn(async () => ({})) } as unknown as AuthApi;
  const manager = { completeOAuth: jest.fn(async action => action()), authorized: jest.fn(async action => action('lens-access')) } as unknown as SessionManager;
  return { api, manager };
}
describe('Android native Google — mocked native boundary', () => {
  const previousId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  beforeEach(() => {
    jest.clearAllMocks(); process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = 'synthetic.apps.googleusercontent.com';
    (Platform as { OS: string }).OS = 'android';
    (GoogleOneTapSignIn.checkPlayServices as jest.Mock).mockResolvedValue(true);
    (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockResolvedValue({ type: 'success', data: { idToken: 'synthetic-id-token' } });
  });
  afterAll(() => { if (previousId === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID; else process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = previousId; });
  it('explicit picker, nonce, no offline access, backend verification before accepting session', async () => {
    const { api, manager } = setup(); await signInWithGoogle(manager, api);
    expect(GoogleOneTapSignIn.configure).toHaveBeenCalledWith({ webClientId: 'synthetic.apps.googleusercontent.com', nonce, offlineAccess: false, autoSelectOnSignIn: false });
    expect(api.completeNativeGoogle).toHaveBeenCalledWith(challengeId, 'synthetic-id-token');
    expect(manager.completeOAuth).toHaveBeenCalledTimes(1); expect(GoogleOneTapSignIn.signOut).toHaveBeenCalled();
  });
  it('cancel does not send token or accept credentials; a new attempt is allowed', async () => {
    const { api, manager } = setup(); (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockResolvedValueOnce({ type: 'cancelled' });
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('OAUTH_CANCELLED');
    expect(api.completeNativeGoogle).not.toHaveBeenCalled();
    await signInWithGoogle(manager, api); expect(api.completeNativeGoogle).toHaveBeenCalledTimes(1);
  });
  it('missing token fails closed', async () => {
    const { api, manager } = setup(); (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockResolvedValue({ type: 'success', data: {} });
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('GOOGLE_TOKEN_INVALID'); expect(api.completeNativeGoogle).not.toHaveBeenCalled();
  });
  it('no credential points to Google account setup instead of invalid-token error', async () => {
    const { api, manager } = setup();
    (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockResolvedValue({ type: 'noSavedCredentialFound' });
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('GOOGLE_NO_CREDENTIAL');
    expect(api.completeNativeGoogle).not.toHaveBeenCalled();
  });
  it('Nitro Throwable message without JS code still maps configuration failure', async () => {
    const { api, manager } = setup();
    (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockRejectedValue(new Error('GoogleSignInException: Developer console is not set up correctly.'));
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('GOOGLE_CONFIG_INVALID');
    expect(api.completeNativeGoogle).not.toHaveBeenCalled();
  });
  it.each([['PLAY_SERVICES_NOT_AVAILABLE', 'GOOGLE_PLAY_SERVICES_UNAVAILABLE'], ['DEVELOPER_ERROR', 'GOOGLE_CONFIG_INVALID'], ['SIGN_IN_CANCELLED', 'OAUTH_CANCELLED']])('maps %s without falling back to a browser', async (code, expected) => {
    const { api, manager } = setup(); (GoogleOneTapSignIn.presentExplicitSignIn as jest.Mock).mockRejectedValue({ code });
    await expect(signInWithGoogle(manager, api)).rejects.toThrow(expected); expect(api.completeNativeGoogle).not.toHaveBeenCalled();
  });
  it('reauth/link carry Lens bearer and never replace the current Lens session', async () => {
    const { api, manager } = setup(); await signInWithGoogle(manager, api, 'reauth');
    expect(api.startNativeGoogle).toHaveBeenCalledWith('reauth', 'lens-access');
    expect(api.completeNativeGoogle).toHaveBeenCalledWith(challengeId, 'synthetic-id-token', 'lens-access');
    expect(manager.completeOAuth).not.toHaveBeenCalled();
  });
  it('missing client ID or web platform never opens the picker', async () => {
    const { api, manager } = setup(); delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('GOOGLE_NOT_CONFIGURED');
    (Platform as { OS: string }).OS = 'web';
    await expect(signInWithGoogle(manager, api)).rejects.toThrow('GOOGLE_ANDROID_ONLY'); expect(GoogleOneTapSignIn.presentExplicitSignIn).not.toHaveBeenCalled();
  });
});
