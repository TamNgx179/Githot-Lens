import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { AppState, View } from 'react-native';
import { ActivityIndicator, Button, Checkbox, IconButton, Text } from 'react-native-paper';
import { randomUUID } from 'expo-crypto';
import { useAuth } from '../features/auth/context/AuthProvider';
import { createExpoChatTransport } from '../features/chat/api/expo-chat-transport';
import { ChatQueueRunner } from '../features/chat/services/chat-queue-runner';
import type { ChatConsent, ChatTurn } from '../features/chat/types/chat.types';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { localFeatures } from './local-storage';
import type { LocalFeatures } from './local-feature-runtime';
import { createHttpClient } from '../shared/api/http-client';
import { AuthFailure } from '../features/auth/services/session-manager';
import { useFeedback } from '../shared/feedback/FeedbackProvider';

type ContextValue = { features: LocalFeatures | null; error: boolean; retry(): void;
  requestConsent(conversationId: string, turn: ChatTurn): Promise<ChatConsent | null> };
const Context = createContext<ContextValue | null>(null);
export function useLocalFeatures() {
  const value = useContext(Context);
  if (!value) throw new Error('FEATURE_RUNTIME_REQUIRED');
  return value;
}
type Capabilities = { provider: string; model: string; available: boolean; privateEligible: boolean };
type Disclosure = { conversationId: string; turn: ChatTurn; features: LocalFeatures; capabilities: Capabilities; resolve(consent: ChatConsent | null): void };

export function FeatureRuntimeProvider({ children }: PropsWithChildren) {
  const { manager, user } = useAuth();
  const { t } = usePreferences();
  const feedback = useFeedback();
  const epoch = manager.sessionEpoch;
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState<LocalFeatures | null>(null);
  const [error, setError] = useState(false);
  const [disclosure, setDisclosure] = useState<Disclosure | null>(null);
  const [demo, setDemo] = useState(false);
  const features = ready?.epoch === epoch && ready.isCurrent() ? ready : null;
  useEffect(() => {
    let alive = true;
    setError(false); setReady(null);
    const transport = createExpoChatTransport(process.env.EXPO_PUBLIC_API_URL!, async () => {
      if (manager.sessionEpoch !== epoch) throw new Error('SESSION_CHANGED');
      const token = await manager.authorized(async token => token);
      if (manager.sessionEpoch !== epoch) throw new Error('SESSION_CHANGED');
      return token;
    });
    void localFeatures.get(manager, transport).then(value => { if (alive && value.isCurrent()) setReady(value); })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; localFeatures.stop(); };
  }, [manager, epoch, user?.id, attempt]);
  useEffect(() => {
    if (!features) return;
    // Successful probe is reachability evidence, not merely Wi-Fi association.
    let online = false, stopped = false, checking = false;
    let controller: AbortController | null = null;
    const runner = new ChatQueueRunner({ service: features.chat, isOnline: () => online,
      isForeground: () => AppState.currentState === 'active', now: Date.now });
    const probe = async () => {
      if (checking || stopped || AppState.currentState !== 'active') return;
      checking = true;
      controller = new AbortController();
      const activeController = controller;
      const timeout = setTimeout(() => activeController.abort(), 5000);
      try { online = (await fetch(`${process.env.EXPO_PUBLIC_API_URL}/v1/health/liveness`, { signal: activeController.signal })).ok;
        if (!stopped && features.isCurrent()) await runner.run();
      } catch { online = false; } finally { clearTimeout(timeout); checking = false; }
    };
    const stop = () => { stopped = true; controller?.abort(); runner.stop(); features.chat.cancel(); };
    const detach = features.onStop(stop);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void probe(); });
    const timer = setInterval(() => { void probe(); }, 15000);
    void probe();
    return () => { stop(); detach(); sub.remove(); clearInterval(timer); };
  }, [features]);
  useEffect(() => { if (disclosure && !disclosure.features.isCurrent()) { disclosure.resolve(null); setDisclosure(null); } }, [epoch, disclosure]);
  useEffect(() => () => disclosure?.resolve(null), [disclosure]);
  const finish = (approved: boolean) => {
    if (!disclosure) return;
    const { turn, conversationId, features } = disclosure;
    disclosure.resolve(approved && features.isCurrent() && (demo || disclosure.capabilities.privateEligible) ? {
      id: randomUUID(), ownerId: features.ownerId, conversationId, requestId: turn.requestId,
      prompt: turn.prompt, expiresAt: Date.now() + 5 * 60_000, disclosureVersion: 'chat-v1',
      dataClass: demo ? 'demo' : 'private', ...(turn.rag ? { rag: { ...turn.rag } } : {}),
    } : null);
    setDisclosure(null);
  };
  const value = useMemo<ContextValue>(() => ({ features, error, retry: () => setAttempt(x => x + 1),
    requestConsent: async (conversationId, turn) => {
      if (!features?.isCurrent()) return Promise.resolve(null);
      const request = createHttpClient(process.env.EXPO_PUBLIC_API_URL!, (status, code) => new AuthFailure(status, code), 'CHAT_UNAVAILABLE');
      let capabilities: Capabilities;
      try {
        capabilities = await manager.authorized(token => request<Capabilities>('chat/capabilities', 'GET', undefined, token));
        if (!features.isCurrent()) return null;
        if (!capabilities.available) throw new Error('CHAT_UNAVAILABLE');
      } catch {
        if (features.isCurrent()) feedback.show(t('AI is not available in the current configuration. Your question stays local.', 'AI chưa khả dụng với cấu hình hiện tại. Câu hỏi vẫn lưu local.'), 'info');
        return null;
      }
      setDemo(false);
      return new Promise(resolve => setDisclosure({ features, conversationId, turn, capabilities, resolve }));
    },
  }), [features, error, manager, feedback, t]);
  return <Context.Provider value={value}>{children}
    <KeyboardSafeDialog visible={!!disclosure} busy={false} onClose={() => finish(false)} actions={<>
      <Button onPress={() => finish(false)}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" disabled={!demo && !disclosure?.capabilities.privateEligible} onPress={() => finish(true)}>{t('Agree to send', 'Đồng ý gửi')}</Button>
    </>}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text variant="titleLarge" style={{ flex: 1 }}>{t('Review AI request', 'Xác nhận gửi AI')}</Text>
        <IconButton icon="close" accessibilityLabel={t('Close', 'Đóng')} onPress={() => finish(false)} /></View>
      <Text>{t('Only the question below is sent to Lens and the server-configured AI provider. Local history is not included. Private content is refused when the provider is not eligible. Cancel sends nothing.',
        'Chỉ câu hỏi bên dưới được gửi tới Lens và nhà cung cấp AI cấu hình trên server. Không gửi kèm lịch sử local. Nội dung riêng tư bị chặn nếu nhà cung cấp không đủ điều kiện. Hủy sẽ không gửi.')}</Text>
      <Text selectable>{disclosure?.turn.prompt}</Text>
      <Text>{disclosure?.capabilities.provider} · {disclosure?.capabilities.model}</Text>
      {!disclosure?.capabilities.privateEligible && <Text>{t('This provider is restricted to public/synthetic demo content.', 'Nhà cung cấp này chỉ nhận nội dung demo công khai/giả lập.')}</Text>}
      <Checkbox.Item label={t('This is public/synthetic demo data, without personal or confidential information', 'Đây là dữ liệu công khai/giả lập, không có thông tin cá nhân hay bí mật')}
        status={demo ? 'checked' : 'unchecked'} onPress={() => setDemo(x => !x)} />
    </KeyboardSafeDialog>
  </Context.Provider>;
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
