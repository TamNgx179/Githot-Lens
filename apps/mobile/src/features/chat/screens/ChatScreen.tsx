import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Button, HelperText, Text, TextInput, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ChatService } from '../services/chat-service';
import type { ChatConsent, ChatTurn, Conversation, ConversationSummary } from '../types/chat.types';

export interface ChatScreenProps {
  service: ChatService;
  /** Root presents disclosure/provider eligibility; null means declined. */
  requestConsent?: (conversationId: string, turn: ChatTurn) => Promise<ChatConsent | null>;
}

type Snapshot = { service: ChatService; conversations: ConversationSummary[]; selected: Conversation | null };

/** Integration-ready screen. It does not create a transport, credential or database. */
export function ChatScreen({ service, requestConsent }: ChatScreenProps) {
  const theme = useTheme();
  const { t } = usePreferences();
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selection, setSelection] = useState<{ service: ChatService; id: string } | null>(null);
  const [draft, setDraft] = useState<{ service: ChatService; text: string }>({ service, text: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState(false);
  const reloadId = useRef(0);
  const alive = useRef(false);
  const lock = useRef(false);
  const currentService = useRef(service);
  currentService.current = service;
  const conversations = snapshot?.service === service ? snapshot.conversations : [];
  const selectedId = selection?.service === service ? selection.id : null;
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const selected = snapshot?.service === service && snapshot.selected?.id === selectedId ? snapshot.selected : undefined;
  const prompt = draft.service === service ? draft.text : '';

  const load = async () => {
    const id = ++reloadId.current;
    try {
      const next = await service.list();
      const selected = selectedIdRef.current && next.some((conversation) => conversation.id === selectedIdRef.current)
        ? await service.read(selectedIdRef.current) : null;
      if (alive.current && currentService.current === service && reloadId.current === id) {
        setSnapshot({ service, conversations: next, selected });
      }
    } catch {
      if (alive.current && currentService.current === service) setError(t('Could not read local history.', 'Không đọc được lịch sử local.'));
    }
  };

  useEffect(() => {
    alive.current = true;
    setBusy(false);
    setError('');
    setFieldError(false);
    lock.current = false;
    void load();
    const unsubscribe = service.subscribe(() => { void load(); });
    return () => {
      alive.current = false;
      reloadId.current += 1;
      unsubscribe();
      service.cancel();
    };
  }, [service]);

  useEffect(() => {
    void load();
  }, [selectedId, service]);

  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch {
      if (alive.current && currentService.current === service) {
        setError(t('The operation did not complete. Saved partial replies are kept; review before sending again.', 'Thao tác chưa hoàn tất. Phản hồi đã lưu được giữ lại; kiểm tra trước khi gửi lại.'));
      }
    } finally {
      if (alive.current && currentService.current === service) {
        lock.current = false;
        setBusy(false);
        await load();
      }
    }
  };

  const queue = async () => {
    if (selectedId && !selected) return;
    if (!prompt.trim() || prompt.length > 12_000) { setFieldError(true); return; }
    const conversation = selected ?? await service.create();
    await service.queue(conversation.id, prompt);
    if (alive.current && currentService.current === service) {
      setSelection({ service, id: conversation.id });
      setDraft({ service, text: '' });
    }
  };

  const send = async (turn: ChatTurn) => {
    if (!selected || !requestConsent) return;
    const consent = await requestConsent(selected.id, { ...turn });
    if (!alive.current || currentService.current !== service || !consent) return;
    await service.send(selected.id, turn.id, consent);
  };

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, paddingBottom: insets.bottom + 24, gap: 16, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <Text variant="headlineMedium">{t('Chat', 'Trò chuyện')}</Text>
      <Text>{t('History stays on this device. Saving a question does not send it to AI.', 'Lịch sử ở trên thiết bị này. Lưu câu hỏi chưa gửi nội dung đến AI.')}</Text>
      {!requestConsent && <Text>{t('AI sending is waiting for integration. You can save questions locally.', 'Gửi AI đang chờ tích hợp. Bạn có thể lưu câu hỏi local.')}</Text>}
      {busy && <ActivityIndicator accessibilityLabel={t('Working', 'Đang xử lý')} />}
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void load()}>{t('Read history again', 'Đọc lại lịch sử')}</Button>
      </View>}
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
        const conversation = await service.create();
        if (currentService.current === service && alive.current) setSelection({ service, id: conversation.id });
      })}>{t('New conversation', 'Cuộc trò chuyện mới')}</Button>
      {conversations.length === 0 && <Text>{t('No saved conversations yet.', 'Chưa có cuộc trò chuyện đã lưu.')}</Text>}
      <View style={{ gap: 8 }}>
        {conversations.map((conversation) => <Button key={conversation.id} mode={conversation.id === selectedId ? 'contained-tonal' : 'outlined'} contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setSelection({ service, id: conversation.id })}>
          {conversation.title || t('New conversation', 'Cuộc trò chuyện mới')}
        </Button>)}
      </View>
      {selected?.turns.map((turn) => <View key={turn.id} style={{ backgroundColor: theme.colors.surface, padding: 16, borderRadius: 16, gap: 12 }}>
        <Text variant="labelLarge">{t('You', 'Bạn')}</Text>
        <Text selectable>{turn.prompt}</Text>
        {!!turn.answer && <>
          <Text variant="labelLarge">{t('Assistant', 'Trợ lý')}</Text>
          {/* Plain Text deliberately does not execute HTML/Markdown or load remote images. */}
          <Text selectable>{turn.answer}</Text>
        </>}
        <Text accessibilityLiveRegion="polite">{statusLabel(turn.status, t)}</Text>
        {turn.status === 'queued' && <View style={{ gap: 8 }}>
          <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || !requestConsent} onPress={() => void run(() => send(turn))}>{t('Review and send', 'Xem lại và gửi')}</Button>
          <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(() => service.cancelQueued(selected.id, turn.id))}>{t('Cancel saved question', 'Hủy câu hỏi đã lưu')}</Button>
        </View>}
        {turn.status === 'streaming' && <Button contentStyle={{ minHeight: 48 }} onPress={() => service.cancel()}>{t('Stop response', 'Dừng phản hồi')}</Button>}
      </View>)}
      <TextInput mode="outlined" label={t('Question', 'Câu hỏi')} placeholder={t('Write a question to save on this device', 'Nhập câu hỏi để lưu trên thiết bị')} multiline value={prompt} error={fieldError} disabled={busy} onChangeText={(text) => { setDraft({ service, text }); setFieldError(false); }} />
      <HelperText type={fieldError ? 'error' : 'info'} visible>{fieldError ? t('Enter 1–12,000 characters.', 'Nhập từ 1–12.000 ký tự.') : `${prompt.length}/12.000`}</HelperText>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || (!!selectedId && !selected) || !!selected?.turns.some((turn) => turn.status === 'queued' || turn.status === 'streaming')} onPress={() => void run(queue)}>{t('Save question locally', 'Lưu câu hỏi local')}</Button>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function statusLabel(status: ChatTurn['status'], t: (...copy: readonly string[]) => string): string {
  const labels: Record<ChatTurn['status'], [string, string]> = {
    queued: ['Saved locally · not sent', 'Đã lưu local · chưa gửi'],
    streaming: ['Receiving response', 'Đang nhận phản hồi'],
    complete: ['Response complete', 'Phản hồi hoàn tất'],
    interrupted: ['Interrupted · partial response', 'Gián đoạn · phản hồi một phần'],
    cancelled: ['Cancelled', 'Đã hủy'],
    failed: ['Failed · review before retrying', 'Lỗi · kiểm tra trước khi thử lại'],
  };
  return t(...labels[status]);
}
