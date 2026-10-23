import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import { useAuth } from '../features/auth/context/AuthProvider';
import type { ChatConsent, ChatTurn, ChatTransport } from '../features/chat/types/chat.types';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { localFeatures } from './local-storage';
import type { LocalFeatures } from './local-feature-runtime';
import { useFeedback } from '../shared/feedback/FeedbackProvider';

type ContextValue = { features: LocalFeatures | null; error: boolean; retry(): void;
  requestConsent(conversationId: string, turn: ChatTurn): Promise<ChatConsent | null> };
const Context = createContext<ContextValue | null>(null);
export function useLocalFeatures() {
  const value = useContext(Context);
  if (!value) throw new Error('FEATURE_RUNTIME_REQUIRED');
  return value;
}

/** Local root wiring only. Feature-owned AI/Chat implementation remains unchanged. */
export function FeatureRuntimeProvider({ children }: PropsWithChildren) {
  const { manager, user } = useAuth();
  const { t } = usePreferences();
  const feedback = useFeedback();
  const epoch = manager.sessionEpoch;
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState<LocalFeatures | null>(null);
  const [error, setError] = useState(false);
  const features = ready?.epoch === epoch && ready.isCurrent() ? ready : null;
  useEffect(() => {
    let alive = true;
    setError(false); setReady(null);
    // No background queue runner or provider request until the owners hand off safe Chat integration.
    const transport: ChatTransport = { async *stream() { throw new Error('CHAT_INTEGRATION_PENDING'); } };
    void localFeatures.get(manager, transport).then(value => { if (alive && value.isCurrent()) setReady(value); })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; localFeatures.stop(); };
  }, [manager, epoch, user?.id, attempt]);
  const value = useMemo<ContextValue>(() => ({ features, error, retry: () => setAttempt(x => x + 1),
    requestConsent: async () => {
      if (features?.isCurrent()) feedback.show(t(
        'AI sending is waiting for the Chat/provider owners to complete integration. Your question stays local.',
        'Gửi AI đang chờ chủ phần Chat/provider hoàn tất tích hợp. Câu hỏi vẫn lưu local.',
      ), 'info');
      return null;
    },
  }), [features, error, feedback, t]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function LocalFeatureBoundary({ children }: PropsWithChildren) {
  const { features, error, retry } = useLocalFeatures();
  const { t } = usePreferences();
  if (features) return <>{children}</>;
  return <View style={{ flex: 1, padding: 24, gap: 16, justifyContent: 'center', alignItems: 'center' }}>
    {error ? <><Text>{t('Local storage could not be opened. Your data has not been reset.', 'Không mở được dữ liệu local. Dữ liệu của bạn không bị xóa.')}</Text>
      <Button onPress={retry}>{t('Retry', 'Thử lại')}</Button></> : <ActivityIndicator accessibilityLabel={t('Opening local data', 'Đang mở dữ liệu local')} />}
  </View>;
}
