import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { authApi, authManager } from '../../../app/auth-runtime';
const KEY = 'lens-push-installation';
async function installation() {
  let id = await SecureStore.getItemAsync(KEY);
  if (!id) {
    id = Crypto.randomUUID();
    await SecureStore.setItemAsync(KEY, id);
  }
  return id;
}
export async function enablePush() {
  if (Platform.OS !== 'android' || !authManager || !authApi)
    throw new Error('Android development build required.');
  await Notifications.setNotificationChannelAsync('lens-updates', {
    name: 'Lens updates',
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted)
    throw new Error(
      'Notification permission denied. You can enable it in Android Settings.',
    );
  const token = await Notifications.getDevicePushTokenAsync();
  const id = await installation();
  const result = await authManager.authorized((access) =>
    authApi!.registerPush(
      { installationId: id, token: String(token.data) },
      access,
    ),
  );
  return result;
}
export const registerPush = enablePush;
export async function refreshPushRegistration() {
  if (Platform.OS !== 'android' || !authApi || !authManager) return;
  const profile = await authManager.authorized((access) => authApi!.me(access));
  if (!profile.pushEnabled) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  const id = await installation(),
    token = await Notifications.getDevicePushTokenAsync();
  await authManager.authorized((access) =>
    authApi!.registerPush(
      { installationId: id, token: String(token.data) },
      access,
    ),
  );
}
export async function disablePush() {
  if (!authManager || !authApi) return;
  const id = await SecureStore.getItemAsync(KEY);
  if (id)
    await authManager.authorized((access) => authApi!.removePush(id, access));
}
