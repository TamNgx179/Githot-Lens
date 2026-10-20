import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Button, Text, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DocumentService } from '../services/document-service';
import type { RagIndexConsent, RagIndexService, RagIndexState } from '../services/rag-index-service';
import type { SelectedContent } from '../types/document.types';

export interface DocumentRagTools {
  service: RagIndexService;
  /** Show the exact text/pages plus provider eligibility. Null means declined. */
  requestConsent(content: SelectedContent): Promise<RagIndexConsent | null>;
}

export interface ReadyDocumentSelection {
  documentId: string;
  version: number;
  name: string;
}

interface Props {
  documents: DocumentService;
  tools: DocumentRagTools;
  documentId: string;
  version: number;
  name: string;
  pages: readonly number[];
  disabled?: boolean;
  onAsk?: (selection: ReadyDocumentSelection) => void;
}

export function DocumentRagPanel({ documents, tools, documentId, version, name, pages, disabled, onAsk }: Props) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [state, setState] = useState<RagIndexState | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<SelectedContent | null>(null);
  const lifecycle = useRef(0);
  const revision = useRef(0);
  const lock = useRef(false);
  const pageKey = [...pages].sort((a, b) => a - b).join(',');

  const load = async () => {
    const generation = lifecycle.current;
    const read = ++revision.current;
    try {
      const next = await tools.service.state(documentId);
      const eligible = await tools.service.canAsk(documentId, version, pages);
      if (lifecycle.current === generation && revision.current === read) { setState(next); setReady(eligible); }
    } catch {
      if (lifecycle.current === generation && revision.current === read) {
        setReady(false); setError(t('Could not read document index status.', 'Không đọc được trạng thái chỉ mục tài liệu.'));
      }
    }
  };

  useEffect(() => {
    lifecycle.current += 1; lock.current = false;
    setState(null); setReady(false); setBusy(false); setError(''); setPreview(null);
    void load();
    const unsubscribe = tools.service.subscribe(() => { void load(); });
    return () => {
      lifecycle.current += 1; revision.current += 1;
      unsubscribe(); tools.service.cancel(documentId);
    };
  }, [documents, tools, documentId, version, pageKey]);

  const run = async (operation: (isCurrent: () => boolean) => Promise<void>) => {
    if (lock.current) return;
    const generation = lifecycle.current;
    const isCurrent = () => lifecycle.current === generation;
    lock.current = true; setBusy(true); setError('');
    try { await operation(isCurrent); }
    catch {
      if (isCurrent()) { setReady(false); setError(t('Document action failed. Check its version, connection and consent before trying again.', 'Thao tác tài liệu thất bại. Kiểm tra phiên bản, kết nối và đồng ý trước khi thử lại.')); }
    } finally {
      if (isCurrent()) { lock.current = false; setBusy(false); await load(); }
    }
  };

  return <View style={{ gap: 8 }}>
    <Text variant="titleMedium">{t('Ask about selected pages', 'Hỏi theo các trang đã chọn')}</Text>
    <Text>{t(`Pages to index: ${pageKey || 'none'}. Creating an index sends their text for embedding only after your consent.`, `Trang tạo chỉ mục: ${pageKey || 'chưa chọn'}. Chỉ gửi chữ để tạo embedding sau khi bạn đồng ý.`)}</Text>
    <Text accessibilityLiveRegion="polite">{state?.phase === 'cleanup_pending'
      ? t('Remote cleanup pending · questions are blocked.', 'Đang chờ dọn dữ liệu từ xa · chưa thể hỏi.')
      : ready ? t('Selected pages are ready for questions.', 'Các trang đã chọn sẵn sàng để hỏi.')
      : state?.phase === 'indexing' || state?.phase === 'preparing' ? t('Preparing document index…', 'Đang chuẩn bị chỉ mục tài liệu…')
      : t('These pages need an index before asking. A changed or expired document needs new consent.', 'Cần tạo chỉ mục cho các trang này trước khi hỏi. Tài liệu đã sửa hoặc hết hạn cần đồng ý lại.')}</Text>
    {busy && <ActivityIndicator accessibilityLabel={t('Preparing document questions', 'Đang chuẩn bị hỏi theo tài liệu')} />}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    <Button contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !pages.length || ready || state?.phase === 'indexing' || state?.phase === 'preparing' || state?.phase === 'cleanup_pending'} onPress={() => void run(async (isCurrent) => {
      const content = await documents.select(documentId, version, pages);
      if (!isCurrent()) return;
      setPreview(content);
    })}>{t('Review and prepare selected pages', 'Xem lại và chuẩn bị các trang đã chọn')}</Button>
    {preview && !ready && <View style={{ gap: 8 }}>
      <Text variant="titleSmall">{t('Review the exact text to send', 'Xem lại chính xác nội dung sẽ gửi')}</Text>
      {preview.pages.map((page) => <View key={page.page} style={{ gap: 4 }}>
        <Text>{t(`Page ${page.page}`, `Trang ${page.page}`)}</Text><Text selectable>{page.text}</Text>
      </View>)}
      <Text>{t('The previous index for this document may be replaced. Your question will need separate consent in chat.', 'Chỉ mục trước của tài liệu này có thể được thay thế. Câu hỏi vẫn cần đồng ý riêng trong chat.')}</Text>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={disabled || busy || state?.phase === 'indexing' || state?.phase === 'preparing' || state?.phase === 'cleanup_pending'} onPress={() => void run(async (isCurrent) => {
      const consent = await tools.requestConsent({ ...preview, pages: preview.pages.map((page) => ({ ...page })) });
      if (!isCurrent() || !consent) return;
      if (consent.documentId !== documentId || consent.version !== version || consent.pages.length !== pages.length ||
        new Set(consent.pages).size !== pages.length || !pages.every((page) => consent.pages.includes(page))) throw new Error('CONSENT_MISMATCH');
      const previous = await tools.service.state(documentId);
      if (!isCurrent()) return;
      if (previous.phase !== 'not_indexed') {
        const cleanup = await tools.service.forget(documentId);
        if (!isCurrent()) return;
        if (cleanup === 'cleanup_pending') throw new Error('CLEANUP_PENDING');
      }
      await tools.service.index(consent);
      if (isCurrent()) setPreview(null);
      })}>{t('Continue to consent and indexing', 'Tiếp tục đồng ý và tạo chỉ mục')}</Button>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setPreview(null)}>{t('Keep local only', 'Chỉ giữ trên thiết bị')}</Button>
    </View>}
    {state?.phase === 'cleanup_pending' && <Button contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async () => { await tools.service.forget(documentId); })}>
      {t('Retry remote cleanup', 'Thử dọn dữ liệu từ xa lại')}
    </Button>}
    <Button contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async () => { await tools.service.refresh(documentId); })}>
      {t('Check index status', 'Kiểm tra trạng thái chỉ mục')}
    </Button>
    {busy && <Button contentStyle={{ minHeight: 48 }} onPress={() => {
      // Invalidate outstanding disclosure callbacks as well as the current upload.
      lifecycle.current += 1; lock.current = false; setBusy(false);
      tools.service.cancel(documentId); void load();
    }}>{t('Cancel preparation', 'Hủy chuẩn bị')}</Button>}
    <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !ready || !onAsk} onPress={() => void run(async (isCurrent) => {
      if (!await tools.service.canAsk(documentId, version, pages)) throw new Error('INDEX_NOT_READY');
      if (isCurrent()) onAsk?.({ documentId, version, name });
    })}>{t('Ask in chat', 'Hỏi trong chat')}</Button>
  </View>;
}
