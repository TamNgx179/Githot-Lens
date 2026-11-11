import { surfaceDepth } from '../../../shared/components/surface-depth';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { DocumentProcessingIndicator } from './DocumentProcessingIndicator';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DocumentJobSnapshot } from '../../document-jobs';
import type { DocumentService } from '../services/document-service';
import type { SelectedContent } from '../types/document.types';

export interface CloudSubmitTools {
  /** e.g. `createCloudSubmitter`; runs only after the user confirms the exact text below. */
  submit(content: SelectedContent): Promise<DocumentJobSnapshot>;
}

interface Props {
  documents: DocumentService;
  tools: CloudSubmitTools;
  documentId: string;
  version: number;
  pages: readonly number[];
  disabled?: boolean;
}

/** Checked pages → exact-text review → explicit send. Selecting or previewing never uploads. */
export function CloudSubmitPanel({ documents, tools, documentId, version, pages, disabled }: Props) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [preview, setPreview] = useState<SelectedContent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DocumentJobSnapshot | null>(null);
  const lifecycle = useRef(0);
  const lock = useRef(false);
  const pageKey = [...pages].sort((a, b) => a - b).join(',');

  useEffect(() => {
    lifecycle.current += 1; lock.current = false;
    setPreview(null); setBusy(false); setError(''); setResult(null);
    return () => { lifecycle.current += 1; };
  }, [documents, tools, documentId, version, pageKey]);

  const run = async (operation: (isCurrent: () => boolean) => Promise<void>) => {
    if (lock.current) return;
    const generation = lifecycle.current;
    const isCurrent = () => lifecycle.current === generation;
    lock.current = true; setBusy(true); setError('');
    try { await operation(isCurrent); }
    catch (cause) { if (isCurrent()) setError(cloudErrorLabel(cause, t)); }
    finally { if (isCurrent()) { lock.current = false; setBusy(false); } }
  };

  return <View style={{ gap: 8 }}>
    <Text variant="titleMedium">{t('Process on the server', 'Xử lý trên máy chủ')}</Text>
    {!preview && <Button mode="outlined" contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !pages.length} onPress={() => void run(async (isCurrent) => {
      const content = await documents.select(documentId, version, [...pages]);
      if (isCurrent()) { setResult(null); setPreview(content); }
    })}>{t('Review before sending', 'Xem lại trước khi gửi')}</Button>}
    {preview && <View style={{ ...surfaceDepth(theme.dark, 'card'), gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
      <Text variant="titleSmall">{t('This text will be uploaded to Lens', 'Nội dung này sẽ tải lên máy chủ Lens')}</Text>
      <Text>{t(`Pages ${preview.pages.map((page) => page.page).join(', ')}. ${preview.text.length.toLocaleString()} characters. Uses one processing request from your daily limit. The server keeps it at most 24 hours while waiting and deletes it after processing.`,
        `Trang ${preview.pages.map((page) => page.page).join(', ')}. ${preview.text.length.toLocaleString()} ký tự. Dùng một lượt xử lý trong ngày. Máy chủ giữ tối đa 24 giờ khi chờ xử lý và xóa sau khi xử lý.`)}</Text>
      <Text selectable numberOfLines={12}>{preview.text}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async (isCurrent) => {
          const snapshot = await tools.submit(preview);
          if (isCurrent()) { setResult(snapshot); setPreview(null); }
        })}>{t('Agree and send', 'Đồng ý và gửi')}</Button>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => { setPreview(null); setError(''); }}>{t('Cancel', 'Hủy')}</Button>
      </View>
    </View>}
    {busy && <DocumentProcessingIndicator label={preview ? t('Sending text', 'Đang gửi nội dung') : t('Preparing preview', 'Đang chuẩn bị bản xem trước')} />}
    {result && <Text accessibilityLiveRegion="polite">{receiptLabel(result, t)}</Text>}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
  </View>;
}

function receiptLabel(snapshot: DocumentJobSnapshot, t: (...copy: readonly string[]) => string): string {
  if (snapshot.state === 'waiting_handler') return t('Received. Waiting for processing (up to 24h).', 'Máy chủ đã nhận, đang chờ xử lý (tối đa 24 giờ).');
  if (snapshot.state === 'uploading') return t('Upload unfinished. Retry to continue.', 'Chưa tải xong, thử lại để tiếp tục.');
  if (snapshot.accepted) return t('Received. Follow it in Processing history.', 'Máy chủ đã nhận. Bạn có thể theo dõi trong Lịch sử xử lý.');
  return t('Not confirmed by the server.', 'Máy chủ chưa xác nhận.');
}

function cloudErrorLabel(cause: unknown, t: (...copy: readonly string[]) => string): string {
  const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  switch (code) {
    case 'CLOUD_TEXT_EMPTY': return t('Selected pages have no text.', 'Trang đã chọn không có chữ.');
    case 'CLOUD_TEXT_TOO_LARGE': return t('Too much text (max 50,000). Select fewer pages.', 'Quá dài (tối đa 50.000 ký tự). Chọn ít trang hơn.');
    case 'JOB_QUOTA_EXCEEDED': return t('Processing limit reached (5/day, 1 pending).', 'Đã hết lượt xử lý (5/ngày, 1 đang chờ).');
    case 'JOB_PERMISSION_REQUIRED': return t('Sign in again.', 'Hãy đăng nhập lại.');
    case 'JOB_UNAVAILABLE': return t('Cloud is unavailable right now.', 'Máy chủ tạm thời chưa thể xử lý tài liệu.');
    case 'DOCUMENT_VERSION_CHANGED': return t('The document changed. Review it again.', 'Tài liệu đã đổi, hãy xem lại.');
    default: return t('Cannot reach the server. Retry continues the same request.', 'Không kết nối được máy chủ. Thử lại sẽ tiếp tục yêu cầu cũ.');
  }
}
