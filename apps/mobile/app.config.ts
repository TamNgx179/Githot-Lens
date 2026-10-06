import type { ExpoConfig } from 'expo/config';
// iOS Google plugin chỉ bật sau khi có public URL scheme đúng.
// Android/iOS OAuth phải kiểm trên development build; không secret trong config.
const iosUrlScheme = process.env.EXPO_PUBLIC_GOOGLE_IOS_URL_SCHEME;
const config: ExpoConfig = {
  name: 'Githot Lens', slug: 'githot-lens', scheme: 'githotlens',
  version: '0.1.0', orientation: 'portrait',
  android: { package: 'com.githotlens.app' },
  ios: { bundleIdentifier: 'com.githotlens.app' },
  plugins: ['expo-secure-store', ...(iosUrlScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme }] as [string, { iosUrlScheme: string }]] : [])],
};
export default config;
