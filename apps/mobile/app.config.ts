import type { ExpoConfig } from 'expo/config';
// Plain JSON: Expo loads this file outside Metro, where a .ts import cannot be resolved.
import ANDROID_BUILD from './src/features/updates/android-build.json';
// Android-only: public Google ID; FCM config file supplied locally, never client secrets.
const config: ExpoConfig = {
  name: 'Githot Lens', slug: 'githot-lens', scheme: 'githotlens',
  version: ANDROID_BUILD.versionName, orientation: 'portrait',
  extra: { releaseChannel: process.env.EXPO_PUBLIC_RELEASE_CHANNEL === 'direct' ? 'direct' : 'play' },
  icon: './assets/branding/icon.png',
  platforms: ['android', 'web'], // web chỉ preview; không phát hành web/iOS
  android: { package: ANDROID_BUILD.packageName, versionCode: ANDROID_BUILD.versionCode,
    adaptiveIcon: { foregroundImage: './assets/branding/adaptive-foreground.png', backgroundColor: '#FFF1E3',
      monochromeImage: './assets/branding/adaptive-monochrome.png' },
    ...(process.env.GOOGLE_SERVICES_FILE ? { googleServicesFile: process.env.GOOGLE_SERVICES_FILE } : {}) },
  plugins: ['./plugins/with-release-signing.cjs', 'expo-secure-store', 'expo-notifications', ['expo-image-picker', { photosPermission: false, cameraPermission: false, microphonePermission: false }]],
};
export default config;
