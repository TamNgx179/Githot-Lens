import type { ExpoConfig } from 'expo/config';
// Android-only: public Google ID; FCM config file supplied locally, never client secrets.
const config: ExpoConfig = {
  name: 'Githot Lens', slug: 'githot-lens', scheme: 'githotlens',
  version: '0.1.1', orientation: 'portrait',
  platforms: ['android', 'web'], // web chỉ preview; không phát hành web/iOS
  android: { package: 'com.githotlens.app', versionCode: 2, ...(process.env.GOOGLE_SERVICES_FILE ? { googleServicesFile: process.env.GOOGLE_SERVICES_FILE } : {}) },
  plugins: ['./plugins/with-release-signing.cjs', 'expo-secure-store', 'expo-notifications', ['expo-image-picker', { photosPermission: false, cameraPermission: false, microphonePermission: false }]],
};
export default config;
