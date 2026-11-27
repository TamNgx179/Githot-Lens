import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { Checkbox, Text, useTheme } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import { AppIcon } from '../shared/components/AppIcon';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { randomUUID, digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { useAuth } from '../features/auth/context/AuthProvider';
import type { ChatConsent, ChatTurn, ChatRagSelection } from '../features/chat/types/chat.types';
import { RagIndexService, type RagIndexConsent } from '../features/documents/services/rag-index-service';
import type { SelectedContent } from '../features/documents/types/document.types';
import type { ReadyDocumentSelection } from '../features/documents/components/DocumentRagPanel';
import { createCloudJobApi, type CloudFetch } from '../features/document-jobs/cloud-job-api';
import { assertCloudPurpose } from '../features/document-jobs/cloud-capabilities';
import { CloudJobRuntime } from '../features/document-jobs/cloud-job-runtime';
import type { CalendarEditorRequest } from '../features/calendar/contracts';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { appTimezone } from '../shared/preferences/timezone';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { localFeatures } from './local-storage';
import type { LocalFeatures } from './local-feature-runtime';
import { nativeFeatureTools } from './native-feature-tools';
import { createRagJobClient, createTextJobUploader, featureRequests, parseFeatureCapabilities } from './feature-integration';
import { calendarDocumentEnvelope } from './calendar-document';
import { cloudUploadBytes } from './cloud-upload-input';
import { createReportsApi, type ReportFetch } from '../features/reports/api/reports.api';

const sha256 = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
type Disclosure = { title: string; text: string; demoRequired: boolean; calendar?: { provider: string; timezone: string; selectedText: string }; resolve(accepted: boolean): void };

/** Root-only composition: shared status/upload runtime and explicit per-request consent. */
export function useFeatureIntegration(features: LocalFeatures | null) {
  const { manager } = useAuth(), { t } = usePreferences(), feedback = useFeedback(), theme = useTheme();
  const [ragSelection, setRagSelection] = useState<ReadyDocumentSelection | null>(null);
  const [openPage, setOpenPage] = useState<(ChatRagSelection & { page: number }) | null>(null);
  const [calendarReview, setCalendarReview] = useState<CalendarEditorRequest | null>(null);
  const [calendarUpload, setCalendarUpload] = useState<{ owner: LocalFeatures; documentId: string } | null>(null);
  const activeCalendarUpload = useRef<typeof calendarUpload>(null);
  const [disclosure, setDisclosure] = useState<Disclosure | null>(null), [demo, setDemo] = useState(false);
  const [showSelectedText, setShowSelectedText] = useState(false);
  const pending = useRef<Disclosure | null>(null);
  const settle = useCallback((accepted: boolean) => { const old = pending.current; pending.current = null; setDisclosure(null); old?.resolve(accepted); }, []);
  const integration = useMemo(() => {
    if (!features) return null;
    const native = nativeFeatureTools(features);
    try {
      const baseUrl = process.env.EXPO_PUBLIC_API_URL;
      if (!baseUrl) return { native, online: null };
      const token = () => manager.authorized(async accessToken => accessToken);
      const network = { controller: new AbortController() };
      const request = featureRequests({ baseUrl, token, current: features.isCurrent, fetch: expoFetch as unknown as CloudFetch, allowHttp: __DEV__ });
      const capabilities = async () => parseFeatureCapabilities(await request('integrations/features'));
      const api = createCloudJobApi({ baseUrl, current: features.isCurrent, token, fetch: expoFetch as unknown as CloudFetch, allowHttp: __DEV__, sha256, signal: () => network.controller.signal,
        openInput: uri => cloudUploadBytes(new File(uri), 2 * 1024 * 1024) });
      const runtime = new CloudJobRuntime(api, localFeatures.references(features), features.isCurrent, () => AppState.currentState === 'active');
      const upload = createTextJobUploader({ runtime, assertPurpose: purpose => assertCloudPurpose(api, purpose), current: () => features.isCurrent() && AppState.currentState === 'active', id: randomUUID, sha256, writeText: native.writeText, deleteFile: native.deleteFile });
      const rag = new RagIndexService({ documents: features.documents, session: features, now: Date.now, sha256,
        client: createRagJobClient({ request, capabilities, upload, runtime }) });
      // AI-answer reports (Phát): independent of chat/flags so reporting stays available (AC-15).
      const reports = createReportsApi({ baseUrl, token, current: features.isCurrent, fetch: expoFetch as unknown as ReportFetch, allowHttp: __DEV__ });
      return { native, online: { api, runtime, rag, capabilities, upload, network, reports } };
    } catch { return { native, online: null }; }
  }, [features, manager]);
  useEffect(() => {
    settle(false); setRagSelection(null); setOpenPage(null); setCalendarReview(null);
    const stop = features?.onStop(() => { integration?.online?.network.controller.abort(); integration?.online?.rag.reset(); integration?.native.dispose(); settle(false); });
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { settle(false); features?.chat.cancel(); integration?.online?.network.controller.abort(); }
      else if (integration?.online) integration.online.network.controller = new AbortController();
    });
    return () => { settle(false); stop?.(); sub.remove(); integration?.online?.network.controller.abort(); integration?.online?.rag.reset(); integration?.native.dispose(); };
  }, [features, integration]);
  const ask = useCallback((value: Omit<Disclosure, 'resolve'>) => new Promise<boolean>(resolve => {
    if (pending.current || !features?.isCurrent() || AppState.currentState !== 'active') return resolve(false);
    const next = { ...value, resolve }; pending.current = next; setDemo(false); setShowSelectedText(false); setDisclosure(next);
  }), [features]);
  const unavailable = useCallback(() => feedback.show(t('Online feature is not configured or eligible. Local work is still available.', 'Tính năng online chưa được cấu hình hoặc chưa đủ điều kiện. Bạn vẫn dùng được local.'), 'info'), [feedback, t]);
  const requestConsent = useCallback(async (conversationId: string, turn: ChatTurn, options?: { directTextSend: true }): Promise<ChatConsent | null> => {
    try {
      const online = integration?.online;
      if (!features || !online) { unavailable(); return null; }
      const cap = await online.capabilities();
      if (!features.isCurrent() || !cap.chat || !cap.provider || cap.provider.blocked || turn.rag && (!cap.ragAnswer || !await online.rag.canAsk(turn.rag.documentId, turn.rag.version))) { unavailable(); return null; }
      const direct = options?.directTextSend && cap.privateChat && !turn.rag;
      const accepted = direct ? AppState.currentState === 'active' : await ask({ title: t('Review sending to AI', 'Xem lại trước khi gửi AI'),
        text: `${cap.provider.id} / ${cap.provider.model}\n${t('Prompt and this conversation’s previous turns will be sent. No calendar event is created automatically.', 'Câu hỏi và các lượt trước trong cuộc trò chuyện này sẽ được gửi. Không tự tạo sự kiện lịch.')}\n${turn.rag ? `${turn.rag.documentId} (v${turn.rag.version})\n` : ''}${turn.prompt}`,
        demoRequired: !cap.privateChat || !!turn.rag });
      if (!accepted || !features.isCurrent()) return null;
      return { id: randomUUID(), ownerId: features.ownerId, conversationId, requestId: turn.requestId, prompt: turn.prompt,
        expiresAt: Date.now() + 60_000, ...(turn.rag ? { rag: turn.rag } : {}), disclosureVersion: cap.disclosureVersion,
        dataClass: !cap.privateChat || turn.rag ? 'demo' : 'private' };
    } catch { if (features?.isCurrent()) unavailable(); return null; }
  }, [features, integration, ask, unavailable, t]);
  const requestIndexConsent = useCallback(async (content: SelectedContent): Promise<RagIndexConsent | null> => {
    try {
      if (!features || !integration?.online || !(await integration.online.capabilities()).ragIndex) { unavailable(); return null; }
      await assertCloudPurpose(integration.online.api, 'rag-index');
      if (!features.isCurrent() || AppState.currentState !== 'active') return null;
      const accepted = await ask({ title: t('Index demo document', 'Lập chỉ mục tài liệu mẫu'), demoRequired: true,
        text: `${t('Only public/synthetic content. Selected pages go to Lens and the configured embedding provider for a temporary index (at most 24 hours). Uses one cloud job. Answering stays disabled until quality approval.', 'Chỉ dùng dữ liệu công khai/giả lập. Trang đã chọn được gửi tới Lens và nhà cung cấp embedding đã cấu hình để lập chỉ mục tạm (tối đa 24 giờ). Dùng một lượt cloud. Hỏi đáp vẫn khóa cho đến khi duyệt chất lượng.')}\n${content.text}` });
      if (!accepted || !features.isCurrent()) return null;
      return { id: randomUUID(), ownerId: features.ownerId, documentId: content.documentId, version: content.version, pages: content.pages.map(page => page.page), expiresAt: Date.now() + 60_000 };
    } catch { if (features?.isCurrent()) unavailable(); return null; }
  }, [features, integration, ask, unavailable, t]);
  const requestCalendarDocument = useCallback(async (content: SelectedContent) => {
    if (activeCalendarUpload.current?.owner === features) return;
    try {
      const online = integration?.online;
      if (!features || !online) { unavailable(); return; }
      const cap = await online.capabilities();
      if (cap.calendarDraft !== true || !cap.provider || cap.provider.blocked) { unavailable(); return; }
      await assertCloudPurpose(online.api, 'calendar-draft');
      if (!features.isCurrent() || AppState.currentState !== 'active') return;
      const zone = appTimezone();
      const text = await calendarDocumentEnvelope(content, sha256, cap.provider);
      const accepted = await ask({ title: t('Extract calendar drafts', 'Trích bản nháp lịch'), demoRequired: true,
        calendar: { provider: `${cap.provider.id} / ${cap.provider.model}`, timezone: zone, selectedText: content.text },
        text: t('Up to 5 events. 1 cloud job. Review before saving.', 'Tối đa 5 sự kiện. 1 lượt cloud. Kiểm tra trước khi lưu.') });
      if (!accepted || !features.isCurrent()) return;
      if (appTimezone() !== zone) throw new Error('CALENDAR_TIMEZONE_CHANGED');
      const latest = await features.documents.select(content.documentId, content.version, content.pages.map(p => p.page));
      if (await calendarDocumentEnvelope(latest, sha256, cap.provider) !== text) throw new Error('DOCUMENT_VERSION_CHANGED');
      if (!features.isCurrent() || activeCalendarUpload.current?.owner === features) return;
      const upload = { owner: features, documentId: content.documentId };
      activeCalendarUpload.current = upload;
      setCalendarUpload(upload);
      try {
        const job = await online.upload(text, 'calendar-draft', 'calendar-draft-demo-v1', undefined, { documentId: content.documentId, version: content.version }, zone);
        if (features.isCurrent()) {
          if (job.state === 'failed') feedback.show(t('Could not extract calendar drafts. Try again.', 'Chưa trích được bản nháp lịch. Bạn có thể thử lại.'), 'error');
          else feedback.show(t('Request sent. Check Processing history.', 'Đã gửi yêu cầu. Xem tiến độ trong Lịch sử xử lý.'), 'info');
        }
      } finally {
        if (activeCalendarUpload.current === upload) {
          activeCalendarUpload.current = null;
          setCalendarUpload(null);
        }
      }
    } catch { if (features?.isCurrent()) feedback.show(t('Cannot send calendar extraction. Your local document is unchanged.', 'Chưa gửi được yêu cầu trích lịch. Tài liệu local vẫn được giữ nguyên.'), 'error'); }
  }, [features, integration, ask, unavailable, t, feedback]);
  const consentDialog = <KeyboardSafeDialog visible={!!disclosure} busy={false} onClose={() => settle(false)} actionsLayout={disclosure?.calendar ? 'row' : 'adaptive'} actions={<>
    <Button onPress={() => settle(false)}>{t('Cancel', 'Hủy')}</Button>
    <Button mode="contained" accessibilityLabel={t('Agree and send', 'Đồng ý và gửi')} style={{ flexShrink: 1 }} disabled={!!disclosure?.demoRequired && !demo} onPress={() => settle(true)}>{disclosure?.calendar ? t('Send to AI', 'Gửi AI') : t('Agree and send', 'Đồng ý và gửi')}</Button>
  </>}><Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700' }}>{disclosure?.title}</Text>
    {disclosure?.calendar ? <View style={{ gap: 10, padding: 12, borderRadius: 16, backgroundColor: theme.colors.surfaceVariant }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <AppIcon name="shield-check-outline" size={18} color={theme.colors.primary} />
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 19 }}>{t('Send to', 'Gửi tới')} {disclosure.calendar.provider}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <AppIcon name="clock-outline" size={18} color={theme.colors.primary} />
        <Text style={{ flex: 1, fontSize: 13, lineHeight: 19 }}>{disclosure.calendar.timezone}</Text>
      </View>
      <Text style={{ fontSize: 13, lineHeight: 19, color: theme.colors.onSurfaceVariant }}>{disclosure.text}</Text>
    </View> : <Text selectable style={{ fontSize: 14, lineHeight: 21 }}>{disclosure?.text}</Text>}
    {disclosure?.calendar && <View style={{ padding: 12, gap: 6, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
      <Text style={{ fontSize: 13, color: theme.colors.onSurfaceVariant, fontWeight: '600' }}>{t('Selected text', 'Nội dung đã chọn')}</Text>
      <Text selectable numberOfLines={showSelectedText ? 0 : 4} ellipsizeMode="tail" style={{ fontSize: 14, lineHeight: 21 }}>{disclosure.calendar.selectedText}</Text>
      {disclosure.calendar.selectedText.length > 160 && <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSelectedText }}
        onPress={() => setShowSelectedText(value => !value)} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ fontWeight: '600', color: theme.colors.primary }}>{showSelectedText ? t('Show less', 'Thu gọn') : t('Read full text', 'Xem toàn bộ')}</Text>
      </Pressable>}
    </View>}
    {disclosure?.demoRequired && <Pressable accessibilityRole="checkbox" accessibilityLabel={t('All content/history is public or synthetic; no private data', 'Toàn bộ nội dung/lịch sử là công khai hoặc giả lập, không có dữ liệu riêng tư')}
      accessibilityState={{ checked: demo }} onPress={() => setDemo(!demo)} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, minHeight: 48,
        ...(disclosure.calendar ? { padding: 8, borderRadius: 12, borderWidth: 1, borderColor: demo ? theme.colors.primary : theme.colors.outlineVariant } : {}) }}>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessible={false}><Checkbox status={demo ? 'checked' : 'unchecked'} /></View>
      <Text style={{ flex: 1, paddingTop: 6, fontSize: 14, lineHeight: 21 }}>{disclosure.calendar
        ? t('Public or synthetic content, with no private data.', 'Nội dung công khai hoặc giả lập, không có dữ liệu riêng tư.')
        : t('All content/history is public or synthetic; no private data', 'Toàn bộ nội dung/lịch sử là công khai hoặc giả lập, không có dữ liệu riêng tư')}</Text>
    </Pressable>}
  </KeyboardSafeDialog>;
  return { integration, requestConsent, requestIndexConsent, requestCalendarDocument,
    uploadingCalendarDocumentId: calendarUpload?.owner === features ? calendarUpload?.documentId : undefined,
    ragSelection, setRagSelection, openPage, setOpenPage, calendarReview, setCalendarReview, consentDialog };
}
