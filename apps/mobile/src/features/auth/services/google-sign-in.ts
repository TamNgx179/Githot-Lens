import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { SessionManager } from './session-manager';
export async function signInWithGoogle(manager: SessionManager) {
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (!webClientId) throw new Error('GOOGLE_NOT_CONFIGURED');
  GoogleSignin.configure({ webClientId, iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID });
  await GoogleSignin.hasPlayServices();
  const response = await GoogleSignin.signIn();
  if (response.type !== 'success' || !response.data.idToken) return;
  await manager.google(response.data.idToken);
}
