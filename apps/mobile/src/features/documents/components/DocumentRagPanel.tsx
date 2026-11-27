import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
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
  pages?: readonly number[];
}

interface Props {
  documents: DocumentService;
  tools: DocumentRagTools;
  documentId: string;
  version: number;
  name: string;
  pages: readonly number[];
  disabled?: boolean;
  compact?: boolean;
  prepareOnly?: boolean;
  onAsk?: (selection: ReadyDocumentSelection) => void;
}

export function DocumentRagPanel({ documents, tools, documentId, version, name, pages, disabled, onAsk, compact = false, prepareOnly = false }: Props) {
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
  // True while the visible error came from load(); a later successful load clears only that one.
  const loadError = useRef(false);
  const pageKey = [...pages].sort((a, b) => a - b).join(',');

  const load = async () => {
    const generation = lifecycle.current;
    const read = ++revision.current;
    try {
      const next = await tools.service.state(documentId);
      const eligible = await tools.service.canAsk(documentId, version, pages);
      if (lifecycle.current === generation && revision.current === read) {
        setState(next); setReady(eligible);
        if (loadError.current) { loadError.current = false; setError(''); }
      }
    } catch {
      if (lifecycle.current === generation && revision.current === read) {
        setReady(false); loadError.current = true; setError(t('Could not check the index.', 'Không kiểm tra được chỉ mục.'));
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
    lock.current = true; setBusy(true); loadError.current = false; setError('');
    try { await operation(isCurrent); }
    catch {
      if (isCurrent()) { setReady(false); setError(t('Failed. Check version, connection and consent.', 'Lỗi. Kiểm tra phiên bản, mạng và quyền gửi.')); }
    } finally {
      if (isCurrent()) { lock.current = false; setBusy(false); await load(); }
    }
  };

  if (prepareOnly && ready) return null;
  return <View style={{ gap: 8 }}>
    {!prepareOnly && <Text variant="titleMedium">{compact ? t('Ask about this document', 'Hỏi về tài liệu') : t('Ask about selected pages', 'Hỏi theo trang đã chọn')}</Text>}
    {!compact && <Text>{t(`Pages: ${pageKey || 'none'}. Text is sent only after you agree.`, `Trang: ${pageKey || 'chưa chọn'}. Chỉ gửi chữ khi bạn đồng ý.`)}</Text>}
    {(!compact || state?.phase === 'cleanup_pending' || state?.phase === 'indexing' || state?.phase === 'preparing') && <Text accessibilityLiveRegion="polite">{state?.phase === 'cleanup_pending'
      ? t('Waiting to remove the previous data before you can ask.', 'Chờ xóa dữ liệu cũ trước khi đặt câu hỏi.')
      : ready ? t('Ready to ask.', 'Sẵn sàng để hỏi.')
      : state?.phase === 'indexing' || state?.phase === 'preparing' ? t('Preparing pages…', 'Đang chuẩn bị trang…')
      : t('Index these pages before asking.', 'Cần tạo chỉ mục trước khi hỏi.')}</Text>}
    {busy && <ActivityIndicator accessibilityLabel={t('Preparing', 'Đang chuẩn bị')} />}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    {(!compact || (!preview && !ready && state?.phase !== 'indexing' && state?.phase !== 'preparing' && state?.phase !== 'cleanup_pending')) && <Button mode={compact ? 'contained-tonal' : 'text'} contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !pages.length || ready || state?.phase === 'indexing' || state?.phase === 'preparing' || state?.phase === 'cleanup_pending'} onPress={() => void run(async (isCurrent) => {
      const content = await documents.select(documentId, version, pages);
      if (!isCurrent()) return;
      setPreview(content);
    })}>{t('Prepare pages', 'Chuẩn bị để hỏi')}</Button>}
    {preview && !ready && <View style={{ gap: 8 }}>
      <Text variant="titleSmall">{t('Text to be sent', 'Nội dung sẽ gửi')}</Text>
      {preview.pages.map((page) => <View key={page.page} style={{ gap: 4 }}>
        <Text>{t(`Page ${page.page}`, `Trang ${page.page}`)}</Text><Text selectable>{page.text}</Text>
      </View>)}
      <Text>{t('Replaces the previous index. Questions need separate consent.', 'Thay chỉ mục cũ. Câu hỏi vẫn cần đồng ý riêng.')}</Text>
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
      })}>{t('Agree and index', 'Đồng ý và tạo chỉ mục')}</Button>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setPreview(null)}>{t('Keep on device', 'Giữ trên máy')}</Button>
    </View>}
    {state?.phase === 'cleanup_pending' && <Button contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async () => { await tools.service.forget(documentId); })}>
      {t('Retry cleanup', 'Dọn lại')}
    </Button>}
    {(!compact || state?.phase === 'indexing' || state?.phase === 'preparing') && <Button contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async () => { await tools.service.refresh(documentId); })}>
      {t('Check status', 'Kiểm tra')}
    </Button>}
    {busy && <Button contentStyle={{ minHeight: 48 }} onPress={() => {
      // Invalidate outstanding disclosure callbacks as well as the current upload.
      lifecycle.current += 1; lock.current = false; setBusy(false);
      tools.service.cancel(documentId); void load();
    }}>{t('Cancel', 'Hủy')}</Button>}
    {(!compact || ready) && <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !ready || !onAsk} onPress={() => void run(async (isCurrent) => {
      if (!await tools.service.canAsk(documentId, version, pages)) throw new Error('INDEX_NOT_READY');
      // Hand off the exact page set so chat can re-check it (canAsk) and offer re-preparation.
      if (isCurrent()) onAsk?.({ documentId, version, name, pages: [...pages].sort((a, b) => a - b) });
    })}>{t('Ask in chat', 'Hỏi trong chat')}</Button>}
  </View>;
}
