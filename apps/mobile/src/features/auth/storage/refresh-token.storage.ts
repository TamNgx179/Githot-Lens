import * as SecureStore from 'expo-secure-store';
import type { RefreshStorage } from '../services/session-manager';
const key = 'lens.auth.refresh.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const refreshStorage: RefreshStorage = {
  get: () => SecureStore.getItemAsync(key, options),
  set: token => SecureStore.setItemAsync(key, token, options),
  clear: () => SecureStore.deleteItemAsync(key, options),
};
