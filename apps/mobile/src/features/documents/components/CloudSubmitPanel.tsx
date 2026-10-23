import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Button, Text, useTheme } from 'react-native-paper';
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
    <Text variant="titleMedium">{t('Cloud processing', 'Xử lý cloud')}</Text>
    {!preview && <Button mode="outlined" contentStyle={{ minHeight: 48 }} disabled={disabled || busy || !pages.length} onPress={() => void run(async (isCurrent) => {
      const content = await documents.select(documentId, version, [...pages]);
      if (isCurrent()) { setResult(null); setPreview(content); }
    })}>{t('Review sending selected pages to cloud', 'Xem lại trước khi gửi trang đã chọn lên cloud')}</Button>}
    {preview && <View style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
      <Text variant="titleSmall">{t('This exact text will be uploaded to the Lens server', 'Đúng nội dung này sẽ được tải lên máy chủ Lens')}</Text>
      <Text>{t(`Pages ${preview.pages.map((page) => page.page).join(', ')} · ${preview.text.length.toLocaleString()} characters. Uses 1 of your daily cloud jobs. The server keeps it at most 24 hours while waiting and deletes it after processing.`,
        `Trang ${preview.pages.map((page) => page.page).join(', ')} · ${preview.text.length.toLocaleString()} ký tự. Dùng 1 lượt cloud trong ngày. Máy chủ giữ tối đa 24 giờ khi chờ xử lý và xóa sau khi xử lý.`)}</Text>
      <Text selectable numberOfLines={12}>{preview.text}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={disabled || busy} onPress={() => void run(async (isCurrent) => {
          const snapshot = await tools.submit(preview);
          if (isCurrent()) { setResult(snapshot); setPreview(null); }
        })}>{t('Agree and send', 'Đồng ý và gửi')}</Button>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => { setPreview(null); setError(''); }}>{t('Cancel', 'Hủy')}</Button>
      </View>
    </View>}
    {busy && <ActivityIndicator accessibilityLabel={t('Sending to cloud', 'Đang gửi lên cloud')} />}
    {result && <Text accessibilityLiveRegion="polite">{receiptLabel(result, t)}</Text>}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
  </View>;
}

function receiptLabel(snapshot: DocumentJobSnapshot, t: (...copy: readonly string[]) => string): string {
  if (snapshot.state === 'waiting_handler') return t('Received by the server. It is waiting for a cloud processor (up to 24 hours).', 'Máy chủ đã nhận. Đang chờ bộ xử lý cloud (tối đa 24 giờ).');
  if (snapshot.state === 'uploading') return t('Upload is not finished. Try again to continue the same request.', 'Chưa tải lên xong. Thử lại để tiếp tục đúng yêu cầu cũ.');
  if (snapshot.accepted) return t('Received by the server. Check its status under cloud jobs.', 'Máy chủ đã nhận. Theo dõi trạng thái trong mục job cloud.');
  return t('The server has not confirmed this request.', 'Máy chủ chưa xác nhận yêu cầu này.');
}

function cloudErrorLabel(cause: unknown, t: (...copy: readonly string[]) => string): string {
  const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  switch (code) {
    case 'CLOUD_TEXT_EMPTY': return t('Selected pages have no text to send.', 'Các trang đã chọn không có chữ để gửi.');
    case 'CLOUD_TEXT_TOO_LARGE': return t('Too much text for one cloud job (50,000 characters). Select fewer pages.', 'Quá nhiều chữ cho một job cloud (50.000 ký tự). Hãy chọn ít trang hơn.');
    case 'JOB_QUOTA_EXCEEDED': return t('Cloud limit reached (5 jobs per day, 1 pending at a time). Local processing remains available.', 'Đã hết lượt cloud (5 job/ngày, 1 job đang chờ). Vẫn dùng được xử lý local.');
    case 'JOB_PERMISSION_REQUIRED': return t('Sign in again to use cloud processing.', 'Hãy đăng nhập lại để dùng xử lý cloud.');
    case 'JOB_UNAVAILABLE': return t('Cloud processing is not available right now. Local processing remains available.', 'Hiện chưa dùng được xử lý cloud. Vẫn dùng được xử lý local.');
    case 'DOCUMENT_VERSION_CHANGED': return t('The document changed. Review the latest version again.', 'Tài liệu đã thay đổi. Hãy xem lại phiên bản mới nhất.');
    default: return t('Could not reach the server. Trying again continues the same request instead of creating a new job.', 'Không kết nối được máy chủ. Thử lại sẽ tiếp tục đúng yêu cầu cũ, không tạo job mới.');
  }
}
