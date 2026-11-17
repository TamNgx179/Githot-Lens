import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { DocumentsScreen } from '../../documents/screens/DocumentsScreen';
import type { DocumentService } from '../../documents/services/document-service';
import type { DocumentImportTools } from '../../documents/components/DocumentImportPanel';
import type { DocumentRagTools, ReadyDocumentSelection } from '../../documents/components/DocumentRagPanel';
import type { SelectedContent } from '../../documents/types/document.types';
import { ChatScreen, type ChatScreenProps } from './ChatScreen';

export interface ChatDocumentsScreenProps extends Omit<ChatScreenProps, 'ragSelection' | 'onClearRagSelection' | 'onOpenCitation' | 'canAskDocument'> {
  documents: DocumentService;
  ragTools: DocumentRagTools;
  importTools?: DocumentImportTools;
  onSelectedContent?: (content: SelectedContent) => void;
}

/** Thanh's feature host: local documents → consented index → chat → original source page. */
export function ChatDocumentsScreen({ documents, ragTools, importTools, onSelectedContent, ...chat }: ChatDocumentsScreenProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [tab, setTab] = useState<'chat' | 'documents'>('documents');
  const [fileRequest, setFileRequest] = useState(0);
  const [selection, setSelection] = useState<(ReadyDocumentSelection & { chat: ChatScreenProps['service']; documents: DocumentService }) | null>(null);
  const [source, setSource] = useState<{ documentId: string; version: number; page: number; documents: DocumentService } | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const sourceRequest = useRef(0);
  useEffect(() => {
    generation.current += 1; setSelection(null); setSource(null); setError('');
    return () => { generation.current += 1; };
  }, [chat.service, documents, ragTools]);
  const ragSelection = selection?.chat === chat.service && selection.documents === documents ? selection : null;

  return <View style={{ flex: 1 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 }}>
      <Button contentStyle={{ minHeight: 48 }} mode={tab === 'documents' ? 'contained-tonal' : 'text'} onPress={() => setTab('documents')}>{t('Documents', 'Tài liệu')}</Button>
      <Button contentStyle={{ minHeight: 48 }} mode={tab === 'chat' ? 'contained-tonal' : 'text'} onPress={() => setTab('chat')}>{t('Chat', 'Trò chuyện')}</Button>
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error, paddingHorizontal: 16 }}>{error}</Text>}
    {/* Keep both local composers mounted when moving between a question and its sources. */}
    <View accessibilityElementsHidden={tab !== 'documents'} importantForAccessibility={tab === 'documents' ? 'auto' : 'no-hide-descendants'} style={{ flex: 1, display: tab === 'documents' ? 'flex' : 'none' }}>
      <DocumentsScreen service={documents} importTools={importTools} chatFileRequest={fileRequest ? String(fileRequest) : undefined}
        ragTools={ragTools} openPage={source?.documents === documents ? source : null} onSelectedContent={onSelectedContent}
        onAskDocument={(next) => { setSelection({ ...next, chat: chat.service, documents }); setError(''); setTab('chat'); }} />
    </View>
    <View accessibilityElementsHidden={tab !== 'chat'} importantForAccessibility={tab === 'chat' ? 'auto' : 'no-hide-descendants'} style={{ flex: 1, display: tab === 'chat' ? 'flex' : 'none' }}>
      <ChatScreen {...chat} ragSelection={ragSelection} onClearRagSelection={() => setSelection(null)} onChooseAttachment={source => {
        if (source === 'device') setFileRequest(current => current + 1);
        setTab('documents');
      }}
        canAskDocument={(ref) => ragTools.service.canAsk(ref.documentId, ref.version)}
        onOpenCitation={(ref, citation) => {
          const version = generation.current;
          const request = ++sourceRequest.current;
          void (async () => {
            try {
              const document = await documents.read(ref.documentId);
              if (document.version !== ref.version || !document.pages.some((page) => page.page === citation.page)) throw new Error('SOURCE_CHANGED');
              if (generation.current !== version || sourceRequest.current !== request) return;
              setSource({ documentId: ref.documentId, version: ref.version, page: citation.page, documents }); setError(''); setTab('documents');
            } catch {
              if (generation.current === version && sourceRequest.current === request) setError(t('Source changed. Choose the document again.', 'Nguồn đã thay đổi, hãy chọn lại tài liệu.'));
            }
          })();
        }} />
    </View>
  </View>;
}
