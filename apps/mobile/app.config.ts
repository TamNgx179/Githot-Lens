import type { ExpoConfig } from 'expo/config';
// Android-only: Credential Manager, public Web client ID; không client secret/Firebase.
const config: ExpoConfig = {
  name: 'Githot Lens', slug: 'githot-lens', scheme: 'githotlens',
  version: '0.1.0', orientation: 'portrait',
  platforms: ['android', 'web'], // web chỉ preview; không phát hành web/iOS
  android: { package: 'com.githotlens.app' },
  plugins: ['expo-secure-store'],
};
export default config;
