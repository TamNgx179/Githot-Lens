import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import { ListLoading } from '../shared/components/ListLoading';
import { ScreenHeader } from '../shared/components/ScreenHeader';
import { useAuth } from '../features/auth/context/AuthProvider';
import type { ChatTransport } from '../features/chat/types/chat.types';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { localFeatures } from './local-storage';
import type { LocalFeatures } from './local-feature-runtime';
import { createExpoChatTransport } from '../features/chat/api/expo-chat-transport';
import { useFeatureIntegration } from './use-feature-integration';
import { useSharedFiles } from './use-shared-files';

type ContextValue = { features: LocalFeatures | null; error: boolean; retry(): void } & ReturnType<typeof useFeatureIntegration> & ReturnType<typeof useSharedFiles>;
const Context = createContext<ContextValue | null>(null);
export function useLocalFeatures() {
  const value = useContext(Context);
  if (!value) throw new Error('FEATURE_RUNTIME_REQUIRED');
  return value;
}

/** Local root wiring only. Feature-owned AI/Chat implementation remains unchanged. */
export function FeatureRuntimeProvider({ children }: PropsWithChildren) {
  const { manager, user } = useAuth();
  const epoch = manager.sessionEpoch;
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState<LocalFeatures | null>(null);
  const [error, setError] = useState(false);
  const features = ready?.epoch === epoch && ready.isCurrent() ? ready : null;
  const integration = useFeatureIntegration(features);
  const shared = useSharedFiles(integration.integration?.native ?? null);
  useEffect(() => {
    let alive = true;
    setError(false); setReady(null);
    let transport: ChatTransport = { async *stream() { throw new Error('CHAT_UNAVAILABLE'); } };
    try { if (process.env.EXPO_PUBLIC_API_URL) transport = createExpoChatTransport(process.env.EXPO_PUBLIC_API_URL, () => manager.authorized(async token => token)); }
    catch { /* Local work stays usable with invalid online configuration. */ }
    void localFeatures.get(manager, transport).then(value => { if (alive && value.isCurrent()) setReady(value); })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; localFeatures.stop(); };
  }, [manager, epoch, user?.id, attempt]);
  const value: ContextValue = { features, error, retry: () => setAttempt(x => x + 1), ...integration, ...shared };
  return <Context.Provider value={value}>{children}{integration.consentDialog}</Context.Provider>;
}

export function LocalFeatureBoundary({ children, title }: PropsWithChildren<{ title?: string }>) {
  const { features, error, retry } = useLocalFeatures();
  const { t } = usePreferences();
  if (features) return <>{children}</>;
  return <>
    {title && <ScreenHeader title={title} />}
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      {error ? <><Text>{t('Could not open saved data.', 'Không mở được dữ liệu đã lưu.')}</Text>
        <Button onPress={retry}>{t('Retry', 'Thử lại')}</Button></> : <ListLoading label={t('Opening local data', 'Đang mở dữ liệu trên máy')} />}
    </View>
  </>;
}
