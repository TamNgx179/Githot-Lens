import { useEffect, useMemo, useState } from 'react';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { MainTabParams } from './navigation/navigation.types';
import { randomUUID } from 'expo-crypto';
import { ChatScreen } from '../features/chat/screens/ChatScreen';
import { DocumentsScreen } from '../features/documents/screens/DocumentsScreen';
import { CalendarScreen } from '../features/calendar/screens/CalendarScreen';
import { calendarDraftFromText } from './calendar-document';
import { DocumentRagPanel } from '../features/documents/components/DocumentRagPanel';
import { createCalendarAction, type CalendarEditorRequest } from '../features/calendar/contracts';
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
  const root = useLocalFeatures(), navigation = useNavigation();
  const { t } = usePreferences();
  const chatOnline = root.integration?.online;
  const attachmentTools = useMemo(() => chatOnline ? { service: chatOnline.rag, requestConsent: root.requestIndexConsent } : undefined,
    [chatOnline, root.requestIndexConsent]);
  const [report, setReport] = useState<ReportableAnswer | null>(null);
  useEffect(() => { setReport(null); }, [root.features]); // never carry a report dialog across sessions
  useForegroundChatQueue(root.features, root.integration?.online);
  const review = useMemo(() => createToolProposalReviewer({ createRequestId: randomUUID, calendar: createCalendarAction({
    currentSession: () => root.features?.isCurrent() ? `${root.features.ownerId}:${root.features.epoch}` : null,
    openReview: value => { root.setCalendarReview(value); navigation.navigate('Calendar' as never); },
  }) }), [root.features, navigation]);
  return <LocalFeatureBoundary title={t('Chat', 'Trò chuyện')}>{root.features && <ChatScreen service={root.features.chat} requestConsent={root.requestConsent}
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
    <ReportAnswerDialog answer={report} api={root.integration?.online?.reports ?? null} createId={randomUUID} onClose={() => setReport(null)} /></LocalFeatureBoundary>;
}
export function ConnectedDocumentsScreen() {
  const root = useLocalFeatures(), navigation = useNavigation<NavigationProp<MainTabParams>>(), { t } = usePreferences();
  const online = root.integration?.online;
  const [editor, setEditor] = useState<{ owner: typeof root.features; request: CalendarEditorRequest } | null>(null);
  useEffect(() => { setEditor(null); }, [root.features]);
  const cloudTools = useMemo(() => online && root.features ? { submit: async (content: SelectedContent) => {
    const latest = await root.features!.documents.select(content.documentId, content.version, content.pages.map(page => page.page));
    if (latest.text !== content.text || !root.features!.isCurrent()) throw new Error('DOCUMENT_VERSION_CHANGED');
    return online.upload(latest.text, 'extract-text', 'checked-text-v1', undefined,
      { documentId: latest.documentId, version: latest.version });
  } } : undefined, [online, root.features]);
  const ragTools = useMemo(() => online ? { service: online.rag, requestConsent: root.requestIndexConsent } : undefined,
    [online, root.requestIndexConsent]);
  const documents = (available: boolean) => root.features && <DocumentsScreen service={root.features.documents} importTools={root.integration?.native.importTools}
    inlineLibrary
    cloudOverview={online && root.features ? (renderCompleted, hasCompleted, openDocument) =>
      <CloudJobsPanel features={root.features!} shared={online} compact inlineHistory
        renderCompleted={renderCompleted} hasCompleted={hasCompleted} openDocument={openDocument} /> : undefined}
    isFocused={() => navigation.isFocused?.() ?? true}
    uploadingCalendarDocumentId={root.uploadingCalendarDocumentId}
    readDeviceStatus={root.integration?.native.readDeviceStatus} cloudTools={available ? cloudTools : undefined} ragTools={ragTools} openPage={root.openPage}
    onAskDocument={selection => { root.setRagSelection(selection); navigation.navigate('Chat' as never); }}
    onSelectedContent={content => { void root.requestCalendarDocument(content); }}
    onCreateFromDocument={content => {
      if (root.features?.isCurrent()) setEditor({ owner: root.features, request: {
        source: 'document', requestId: randomUUID(), draft: calendarDraftFromText(content.text),
      } });
    }} />;
  return <LocalFeatureBoundary title={t('Documents', 'Tài liệu')}>{root.features && <>
    {editor && editor.owner === root.features && <CalendarScreen editorOnly externalReview={editor.request}
      onEditorClose={() => setEditor(null)} onCreated={focusDate => {
        setEditor(null);
        navigation.navigate('Calendar', { focusDate, visit: editor.request.requestId });
      }} />}
    {online ? <CloudPurposeGate key={`${root.features.ownerId}:${root.features.epoch}`} api={online.api} purpose="extract-text" inlineNotice>{documents}</CloudPurposeGate> : documents(false)}
  </>}</LocalFeatureBoundary>;
}
