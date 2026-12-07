import { useEffect, useMemo, useRef, useState } from 'react';
import { Text } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import { ClayEmptyState } from '../shared/components/ClayEmptyState';
import { ListLoading } from '../shared/components/ListLoading';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { DocumentImportPanel } from '../features/documents/components/DocumentImportPanel';
import type { LocalDocument } from '../features/documents/types/document.types';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { MainTabParams } from './navigation/navigation.types';
import { randomUUID } from 'expo-crypto';
import { ChatScreen } from '../features/chat/screens/ChatScreen';
import { DocumentsScreen } from '../features/documents/screens/DocumentsScreen';
import { DocumentRagPanel } from '../features/documents/components/DocumentRagPanel';
import { createCalendarAction, type CalendarDraftReview } from '../features/calendar/contracts';
import { createToolProposalReviewer } from '../features/chat/services/tool-proposal-review';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { LocalFeatureBoundary, useLocalFeatures } from './FeatureRuntimeProvider';
import { CloudJobsPanel } from './CloudJobsPanel';
import type { SelectedContent } from '../features/documents/types/document.types';
import { useForegroundChatQueue } from './use-foreground-chat-queue';
import { ReportAnswerDialog, type ReportableAnswer } from '../features/reports/components/ReportAnswerDialog';
import { CloudPurposeGate } from './CloudPurposeGate';

export function ConnectedChatScreen() {
  const root = useLocalFeatures(), navigation = useNavigation<BottomTabNavigationProp<MainTabParams>>();
  const { t } = usePreferences();
  const chatOnline = root.integration?.online;
  const attachmentTools = useMemo(() => chatOnline ? { service: chatOnline.rag, requestConsent: root.requestIndexConsent } : undefined,
    [chatOnline, root.requestIndexConsent]);
  const [report, setReport] = useState<ReportableAnswer | null>(null);
  const [pendingCalendar, setPendingCalendar] = useState<CalendarDraftReview | null>(null);
  const [library, setLibrary] = useState<{ items: LocalDocument[]; loading: boolean; error: boolean } | null>(null);
  const picker = useRef<{ open(): void; resume(): void }>(null);
  const libraryRequest = useRef(0);
  const importTools = root.integration?.native.importTools;
  useEffect(() => {
    setReport(null); setLibrary(null); setPendingCalendar(null);
    return () => { libraryRequest.current += 1; };
  }, [root.features]);
  const closeLibrary = () => { libraryRequest.current += 1; setLibrary(null); };
  const attach = (document: LocalDocument) => {
    if (!root.features?.isCurrent() || document.status !== 'ready') return;
    const pages = document.pages.filter(page => page.text.trim()).map(page => page.page);
    if (!pages.length) return;
    root.setRagSelection({ documentId: document.id, version: document.version, name: document.name, pages });
    closeLibrary();
  };
  const openLibrary = async () => {
    const features = root.features;
    if (!features) return;
    const request = ++libraryRequest.current;
    setLibrary({ items: [], loading: true, error: false });
    try {
      const items = (await features.documents.list()).filter(doc => doc.status === 'ready' && doc.pages.some(page => page.text.trim()));
      if (request === libraryRequest.current && features.isCurrent()) setLibrary({ items, loading: false, error: false });
    } catch {
      if (request === libraryRequest.current && features.isCurrent()) setLibrary({ items: [], loading: false, error: true });
    }
  };
  useForegroundChatQueue(root.features, root.integration?.online);
  const review = useMemo(() => createToolProposalReviewer({ createRequestId: randomUUID, calendar: createCalendarAction({
    currentSession: () => root.features?.isCurrent() ? `${root.features.ownerId}:${root.features.epoch}` : null,
    openReview: setPendingCalendar,
  }) }), [root.features, navigation]);
  return <LocalFeatureBoundary title={t('Chat', 'Trò chuyện')}>{root.features && <ChatScreen service={root.features.chat} requestConsent={root.requestConsent}
    isFocused={navigation.isFocused}
    canPickDeviceFile={!!importTools}
    onChooseAttachment={source => { if (source === 'device') picker.current?.open(); else void openLibrary(); }}
    ragSelection={root.ragSelection ? { documentId: root.ragSelection.documentId, version: root.ragSelection.version, name: root.ragSelection.name } : null}
    onClearRagSelection={() => root.setRagSelection(null)}
    canAskDocument={async selection => !!root.integration?.online && (await root.integration.online.capabilities()).ragAnswer &&
      await root.integration.online.rag.canAsk(selection.documentId, selection.version,
        root.ragSelection?.documentId === selection.documentId && root.ragSelection.version === selection.version ? root.ragSelection.pages : undefined)}
    renderAttachmentSetup={selection => root.features && attachmentTools && root.ragSelection?.documentId === selection.documentId &&
      root.ragSelection.version === selection.version && root.ragSelection.pages?.length
      ? <DocumentRagPanel compact prepareOnly documents={root.features.documents} tools={attachmentTools} documentId={selection.documentId}
        version={selection.version} name={root.ragSelection.name} pages={root.ragSelection.pages} />
      : null}
    onOpenCitation={(selection, source) => { root.setOpenPage({ ...selection, page: source.page }); navigation.navigate('Documents' as never); }}
    onReviewToolProposal={review}
    onReportAnswer={turn => setReport({ turnId: turn.id, answer: turn.answer, model: turn.model })} />}
    {root.features && importTools && <DocumentImportPanel tools={importTools} pickerRef={picker} scope={root.features.documents}
      onSettled={() => {}} onImported={id => {
        void root.features?.documents.read(id).then(attach).catch(() => {});
      }} saveText={async (file, content) => {
        if (root.features?.isCurrent()) attach(await root.features.documents.importText(file.name, content, file.kind === 'markdown' ? 'markdown' : 'text'));
      }} />}
    {library && <KeyboardSafeDialog visible busy={false} placement="bottom" onClose={closeLibrary} actions={
      <Button onPress={closeLibrary}>{t('Close', 'Đóng')}</Button>
    }>
      <Text accessibilityRole="header" variant="titleLarge">{t('Lens documents', 'Tài liệu trong Lens')}</Text>
      {library.loading ? <ListLoading label={t('Loading documents…', 'Đang tải tài liệu…')} />
        : library.error ? <Button onPress={() => void openLibrary()}>{t('Retry loading documents', 'Thử tải lại tài liệu')}</Button>
        : !library.items.length ? <ClayEmptyState compact kind="documents" title={t('No ready documents.', 'Chưa có tài liệu sẵn sàng.')}
          description={t('Add a file to ask Lens about its contents.', 'Thêm tệp để hỏi Lens về nội dung tài liệu.')}>
          {importTools && <Button mode="contained" icon="file-upload-outline" onPress={() => { closeLibrary(); picker.current?.open(); }}>
            {t('Choose file from device', 'Chọn tệp từ thiết bị')}</Button>}
        </ClayEmptyState>
        : library.items.map(doc => <Button key={doc.id} icon="file-document-outline" mode="outlined" contentStyle={{ minHeight: 48 }}
          onPress={() => attach(doc)}>{doc.name}</Button>)}
    </KeyboardSafeDialog>}
    {pendingCalendar && <KeyboardSafeDialog visible busy={false} onClose={() => setPendingCalendar(null)} actions={
      <Button onPress={() => setPendingCalendar(null)}>{t('Cancel', 'Hủy')}</Button>
    }>
      <Text accessibilityRole="header" variant="titleLarge">{t('Where should this event go?', 'Bạn muốn lưu vào lịch nào?')}</Text>
      {(['google', 'device'] as const).map(destination => <Button key={destination} icon="calendar-outline" mode="outlined" onPress={() => {
        if (!root.features?.isCurrent()) return;
        root.setCalendarReview({ ...pendingCalendar, destination });
        setPendingCalendar(null);
        navigation.navigate('Calendar');
      }}>{destination === 'google' ? 'Google Calendar' : t('Device calendar', 'Lịch trên máy')}</Button>)}
    </KeyboardSafeDialog>}
    <ReportAnswerDialog answer={report} api={root.integration?.online?.reports ?? null} createId={randomUUID} onClose={() => setReport(null)} /></LocalFeatureBoundary>;
}
export function ConnectedDocumentsScreen() {
  const root = useLocalFeatures(), navigation = useNavigation(), { t } = usePreferences();
  const route = useRoute<RouteProp<MainTabParams, 'Documents'>>();
  const online = root.integration?.online;
  const cloudTools = useMemo(() => online && root.features ? { submit: async (content: SelectedContent) => {
    const latest = await root.features!.documents.select(content.documentId, content.version, content.pages.map(page => page.page));
    if (latest.text !== content.text || !root.features!.isCurrent()) throw new Error('DOCUMENT_VERSION_CHANGED');
    return online.upload(latest.text, 'extract-text', 'checked-text-v1', undefined,
      { documentId: latest.documentId, version: latest.version });
  } } : undefined, [online, root.features]);
  const ragTools = useMemo(() => online ? { service: online.rag, requestConsent: root.requestIndexConsent } : undefined,
    [online, root.requestIndexConsent]);
  const documents = (available: boolean) => root.features && <DocumentsScreen service={root.features.documents} importTools={root.integration?.native.importTools}
    inlineLibrary chatFileRequest={route.params?.chatFileRequest}
    cloudOverview={online && root.features ? (renderCompleted, hasCompleted, openDocument) =>
      <CloudJobsPanel features={root.features!} shared={online} compact inlineHistory
        renderCompleted={renderCompleted} hasCompleted={hasCompleted} openDocument={openDocument} /> : undefined}
    isFocused={() => navigation.isFocused?.() ?? true}
    uploadingCalendarDocumentId={root.uploadingCalendarDocumentId}
    readDeviceStatus={root.integration?.native.readDeviceStatus} cloudTools={available ? cloudTools : undefined} ragTools={ragTools} openPage={root.openPage}
    onAskDocument={selection => { root.setRagSelection(selection); navigation.navigate('Chat' as never); }}
    onSelectedContent={content => { void root.requestCalendarDocument(content); }}
    onCreateFromDocument={content => { void root.requestCalendarDocument(content); }} />;
  return <LocalFeatureBoundary title={t('Documents', 'Tài liệu')}>{root.features && <>
    {online ? <CloudPurposeGate key={`${root.features.ownerId}:${root.features.epoch}`} api={online.api} purpose="extract-text" inlineNotice>{documents}</CloudPurposeGate> : documents(false)}
  </>}</LocalFeatureBoundary>;
}
