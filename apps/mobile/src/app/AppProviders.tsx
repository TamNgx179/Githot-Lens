import type { PropsWithChildren } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../features/auth/context/AuthProvider';
import { authManager } from './auth-runtime';

export function AppProviders({ children }: PropsWithChildren) {
  return <SafeAreaProvider>{authManager ? <AuthProvider manager={authManager}>{children}</AuthProvider> : children}</SafeAreaProvider>;
}
