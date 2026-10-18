import type { PropsWithChildren } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../features/auth/context/AuthProvider';
import { authManager } from './auth-runtime';
import { PreferencesProvider } from '../shared/preferences/PreferencesProvider';
import { FeedbackProvider } from '../shared/feedback/FeedbackProvider';

export function AppProviders({ children }: PropsWithChildren) {
  return <SafeAreaProvider><PreferencesProvider><FeedbackProvider>{authManager ? <AuthProvider manager={authManager}>{children}</AuthProvider> : children}</FeedbackProvider></PreferencesProvider></SafeAreaProvider>;
}
