import { surfaceDepth } from '../../../shared/components/surface-depth';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { AttachmentSnapshot } from '../services/attachment-selection';
import type { AttachmentError } from '../services/attachment-validation';

export interface AttachmentPanelProps {
  snapshot: AttachmentSnapshot;
  busy?: boolean;
  onAdd(): void;
  onRemove(id: string): void;
  onReplace(id: string): void;
  onProcessLocal?(): void;
  /** Parent must obtain exact-content consent, eligibility and server reservation. */
  onRequestCloud?(): void;
}

export function AttachmentPanel({ snapshot, busy = false, onAdd, onRemove, onReplace, onProcessLocal, onRequestCloud }: AttachmentPanelProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  return <View style={{ gap: 12 }}>
    <Text variant="titleMedium">{t('Attachments', 'Tệp đính kèm')}</Text>
    <Text>{t('Up to 3 files · 25 MB/file · 50 pages/PDF', 'Tối đa 3 tệp · 25 MB/tệp · 50 trang/PDF')}</Text>
    <Text accessibilityLiveRegion="polite">{t('Remaining slots', 'Số tệp có thể thêm')}: {snapshot.validation.remainingSlots}</Text>
    {snapshot.files.map((file, index) => <View key={file.id} style={{ ...surfaceDepth(theme.dark, 'card'), gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.colors.surface }}>
      <Text variant="titleSmall">{file.name}</Text>
      <Text>{file.metadata.sizeBytes === null ? t('Size not checked yet', 'Chưa kiểm tra dung lượng') : `${file.metadata.sizeBytes.toLocaleString()} bytes`}</Text>
      {file.metadata.kind === 'pdf' && <Text>{t('PDF pages', 'Số trang PDF')}: {file.metadata.pdfPages ?? t('Not checked', 'Chưa kiểm tra')}</Text>}
      {snapshot.validation.files[index]?.errors.map((error) => <Text key={error} accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{attachmentErrorLabel(error, t)}</Text>)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} accessibilityLabel={`${t('Replace', 'Thay')} ${file.name}`} onPress={() => onReplace(file.id)}>{t('Replace', 'Thay')}</Button>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} accessibilityLabel={`${t('Remove', 'Bỏ')} ${file.name}`} onPress={() => onRemove(file.id)}>{t('Remove', 'Bỏ')}</Button>
      </View>
    </View>)}
    {snapshot.validation.batchErrors.includes('too-many-files') && <Text style={{ color: theme.colors.error }}>{t('Remove files until at most 3 remain.', 'Bỏ bớt để còn tối đa 3 tệp.')}</Text>}
    {snapshot.validation.batchErrors.includes('total-too-large') && <Text style={{ color: theme.colors.error }}>{t('Total file size exceeds 75 MB.', 'Tổng dung lượng vượt 75 MB.')}</Text>}
    <Button contentStyle={{ minHeight: 48 }} disabled={busy || !snapshot.validation.canAdd} onPress={onAdd}>{t('Add file', 'Thêm tệp')}</Button>
    {onProcessLocal && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !snapshot.validation.valid} onPress={onProcessLocal}>{t('Process on device', 'Xử lý trên thiết bị')}</Button>}
    {snapshot.cloud.status !== 'available' && <Text>{snapshot.cloud.status === 'blocked' ? cloudReason(snapshot.cloud.reason, t) : t('Cloud availability has not been checked.', 'Chưa kiểm tra được kết nối với máy chủ.')}</Text>}
    {snapshot.cloud.status === 'blocked' && snapshot.cloud.retryAt !== undefined && <Text>{t('Retry after', 'Thử lại sau')}: {new Date(snapshot.cloud.retryAt).toISOString()}</Text>}
    {onRequestCloud && <Button mode="outlined" contentStyle={{ minHeight: 48 }} disabled={busy || !snapshot.canRequestCloud} onPress={onRequestCloud}>{t('Review cloud processing', 'Xem yêu cầu xử lý trên máy chủ')}</Button>}
  </View>;
}

function attachmentErrorLabel(error: AttachmentError, t: (...copy: readonly string[]) => string): string {
  const labels: Record<AttachmentError, [string, string]> = {
    'unknown-size': ['Check actual file size before processing.', 'Kiểm tra dung lượng thực trước khi xử lý.'],
    'invalid-size': ['File size is invalid.', 'Dung lượng tệp không hợp lệ.'],
    'file-too-large': ['File exceeds 25 MB.', 'Tệp vượt 25 MB.'],
    'unknown-pages': ['Check PDF page count before processing.', 'Kiểm tra số trang PDF trước khi xử lý.'],
    'invalid-pages': ['PDF page count is invalid.', 'Số trang PDF không hợp lệ.'],
    'too-many-pages': ['PDF exceeds 50 pages.', 'PDF vượt 50 trang.'],
  };
  return t(...labels[error]);
}

function cloudReason(reason: 'quota' | 'offline' | 'policy', t: (...copy: readonly string[]) => string): string {
  const labels = {
    quota: ['Cloud quota is unavailable. Local processing remains available.', 'Máy chủ tạm thời hết hạn mức. Bạn vẫn có thể xử lý trên thiết bị.'],
    offline: ['Cloud requires a connection. Local processing remains available.', 'Cần kết nối mạng để gửi lên máy chủ. Bạn vẫn có thể xử lý trên thiết bị.'],
    policy: ['This content is not eligible for the configured provider.', 'Nội dung không đủ điều kiện gửi provider đã cấu hình.'],
  } as const;
  return t(...labels[reason]);
}
