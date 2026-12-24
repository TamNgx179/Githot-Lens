import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { authApi, authManager } from '../../../app/auth-runtime';
import { PushController, type PushBackend, type PushLanguage, type PushPlatform } from './push-controller';

const KEY = 'lens-push-installation';

const platform: PushPlatform = {
  supported: () => Platform.OS === 'android' && Boolean(authManager && authApi),
  async ensureChannel() {
    await Notifications.setNotificationChannelAsync('lens-updates', {
      name: 'Lens updates',
      importance: Notifications.AndroidImportance.DEFAULT,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  },
  getPermission: () => Notifications.getPermissionsAsync(),
  requestPermission: () => Notifications.requestPermissionsAsync(),
  deviceToken: async () => String((await Notifications.getDevicePushTokenAsync()).data),
  async installationId(create) {
    let id = await SecureStore.getItemAsync(KEY);
    if (!id && create) {
      id = Crypto.randomUUID();
      await SecureStore.setItemAsync(KEY, id);
    }
    return id;
  },
};

const backend: PushBackend = {
  register: (device) => authManager!.authorized((access) => authApi!.registerPush(device, access)),
  remove: async (installationId) => { await authManager!.authorized((access) => authApi!.removePush(installationId, access)); },
  setPreference: (enabled) => authManager!.authorized((access) => authApi!.updateProfile({ pushEnabled: enabled }, access)),
};

export const pushController = new PushController(platform, backend);

/** Sign-out/account switch: unbind this install; the account preference is kept. */
export async function disablePush() {
  if (!authManager || !authApi) return;
  await pushController.removeDevice();
}

export async function refreshPushRegistration(language: PushLanguage, token?: string) {
  if (!platform.supported()) return;
  const profile = await authManager!.authorized((access) => authApi!.me(access));
  await pushController.refresh(profile.pushEnabled, token, language);
}

/** Registers a rotated token. Uses the token from the event: reading it again would emit another event. */
export function watchPushToken(language: () => PushLanguage) {
  return Notifications.addPushTokenListener(({ data }) => {
    const token = String(data);
    if (pushController.isNewToken(token)) void refreshPushRegistration(language(), token).catch(() => {});
  });
}
