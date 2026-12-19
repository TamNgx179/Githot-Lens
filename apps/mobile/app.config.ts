import type { ExpoConfig } from 'expo/config';
// Android-only: public Google ID; FCM config file supplied locally, never client secrets.
const config: ExpoConfig = {
  name: 'Githot Lens', slug: 'githot-lens', scheme: 'githotlens',
  version: '0.1.2', orientation: 'portrait',
  icon: './assets/branding/icon.png',
  platforms: ['android', 'web'], // web chỉ preview; không phát hành web/iOS
  android: { package: 'com.githotlens.app', versionCode: 3,
    adaptiveIcon: { foregroundImage: './assets/branding/adaptive-foreground.png', backgroundColor: '#FFF1E3',
      monochromeImage: './assets/branding/adaptive-monochrome.png' },
    ...(process.env.GOOGLE_SERVICES_FILE ? { googleServicesFile: process.env.GOOGLE_SERVICES_FILE } : {}) },
  plugins: ['./plugins/with-release-signing.cjs', 'expo-secure-store', 'expo-notifications', ['expo-image-picker', { photosPermission: false, cameraPermission: false, microphonePermission: false }]],
};
export default config;
