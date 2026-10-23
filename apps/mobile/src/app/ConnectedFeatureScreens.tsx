import { useMemo } from 'react';
import { useNavigation } from '@react-navigation/native';
import { randomUUID } from 'expo-crypto';
import { ChatScreen } from '../features/chat/screens/ChatScreen';
import { DocumentsScreen } from '../features/documents/screens/DocumentsScreen';
import { createCalendarAction } from '../features/calendar/contracts';
import { createToolProposalReviewer } from '../features/chat/services/tool-proposal-review';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { LocalFeatureBoundary, useLocalFeatures } from './FeatureRuntimeProvider';
import { CloudJobsPanel } from './CloudJobsPanel';
import type { SelectedContent } from '../features/documents/types/document.types';

export function ConnectedChatScreen() {
  const root = useLocalFeatures(), navigation = useNavigation();
  const review = useMemo(() => createToolProposalReviewer({ createRequestId: randomUUID, calendar: createCalendarAction({
    currentSession: () => root.features?.isCurrent() ? `${root.features.ownerId}:${root.features.epoch}` : null,
    openReview: value => { root.setCalendarReview(value); navigation.navigate('Calendar' as never); },
  }) }), [root.features, navigation]);
  return <LocalFeatureBoundary>{root.features && <ChatScreen service={root.features.chat} requestConsent={root.requestConsent}
    ragSelection={root.ragSelection ? { documentId: root.ragSelection.documentId, version: root.ragSelection.version, name: root.ragSelection.name } : null}
    onClearRagSelection={() => root.setRagSelection(null)}
    canAskDocument={async selection => !!root.integration?.online && (await root.integration.online.capabilities()).ragAnswer &&
      await root.integration.online.rag.canAsk(selection.documentId, selection.version)}
    onOpenCitation={(selection, source) => { root.setOpenPage({ ...selection, page: source.page }); navigation.navigate('Documents' as never); }}
    onReviewToolProposal={review} />}</LocalFeatureBoundary>;
}
export function ConnectedDocumentsScreen() {
  const root = useLocalFeatures(), navigation = useNavigation(), feedback = useFeedback(), { t } = usePreferences();
  const online = root.integration?.online;
  const cloudTools = useMemo(() => online && root.features ? { submit: async (content: SelectedContent) => {
    const latest = await root.features!.documents.select(content.documentId, content.version, content.pages.map(page => page.page));
    if (latest.text !== content.text || !root.features!.isCurrent()) throw new Error('DOCUMENT_VERSION_CHANGED');
    return online.upload(latest.text, 'extract-text', 'checked-text-v1');
  } } : undefined, [online, root.features]);
  const ragTools = useMemo(() => online ? { service: online.rag, requestConsent: root.requestIndexConsent } : undefined,
    [online, root.requestIndexConsent]);
  return <LocalFeatureBoundary>{root.features && <>
    <DocumentsScreen service={root.features.documents} importTools={root.integration?.native.importTools}
      readDeviceStatus={root.integration?.native.readDeviceStatus} cloudTools={cloudTools} ragTools={ragTools} openPage={root.openPage}
      onAskDocument={selection => { root.setRagSelection(selection); navigation.navigate('Chat' as never); }}
      onSelectedContent={() => feedback.show(t('Select pages and index them before asking about this document. Selected text is not sent as ordinary chat.', 'Chọn trang và lập chỉ mục trước khi hỏi đáp tài liệu. Nội dung đã chọn không tự gửi thành chat thường.'), 'info')} />
    {online && <CloudJobsPanel features={root.features} shared={online} />}
  </>}</LocalFeatureBoundary>;
}
