import type { PropsWithChildren } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../features/auth/context/AuthProvider';
import { authManager } from './auth-runtime';
import { PreferencesProvider } from '../shared/preferences/PreferencesProvider';

export function AppProviders({ children }: PropsWithChildren) {
  return <SafeAreaProvider><PreferencesProvider>{authManager ? <AuthProvider manager={authManager}>{children}</AuthProvider> : children}</PreferencesProvider></SafeAreaProvider>;
}
