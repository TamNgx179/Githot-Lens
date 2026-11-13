import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Checkbox, HelperText, RadioButton, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ReportsApi } from '../api/reports.api';
import { buildReport, initialExcerpt, REPORT_LIMITS, ReportError, type ReportReason, type ReportReceipt } from '../services/report-draft';

export type ReportableAnswer = { turnId: string; answer: string; model?: string };
type Copy = (en: string, vi: string) => string;

const reasons = (t: Copy): [ReportReason, string][] => [
  ['incorrect', t('Wrong or misleading', 'Sai hoặc gây hiểu nhầm')],
  ['harmful', t('Harmful or offensive', 'Có hại hoặc xúc phạm')],
  ['privacy', t('Reveals personal data', 'Lộ dữ liệu cá nhân')],
  ['other', t('Other', 'Khác')],
];
const errorText = (code: string, t: Copy) => ({
  CONSENT_REQUIRED: t('Confirm what will be sent first.', 'Hãy xác nhận nội dung sẽ gửi.'),
  INVALID: t('Choose a reason and keep the excerpt within 4,000 characters.', 'Chọn lý do và giữ đoạn trích tối đa 4.000 ký tự.'),
  OFFLINE: t('No connection. Nothing was sent; try again.', 'Không có mạng, chưa gửi gì. Hãy thử lại.'),
  SESSION: t('Your session changed. Sign in again to report.', 'Phiên đã thay đổi. Đăng nhập lại để báo cáo.'),
  RATE_LIMIT: t('Too many reports today. Try again tomorrow.', 'Bạn đã báo cáo quá nhiều hôm nay. Thử lại vào ngày mai.'),
} as Record<string, string>)[code] ?? t('Could not send the report. Nothing was changed; try again.', 'Chưa gửi được báo cáo, hãy thử lại.');

/**
 * BR-25: preview + explicit consent; only this answer excerpt (editable, never the prompt or
 * conversation) and the reason are sent. Retrying reuses one clientReportId so the server returns
 * the same receipt instead of a duplicate report.
 */
export function ReportAnswerDialog({ answer, api, createId, onClose }: {
  answer: ReportableAnswer | null; api: ReportsApi | null; createId(): string; onClose(): void;
}) {
  const { t } = usePreferences(), theme = useTheme();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [excerpt, setExcerpt] = useState(''), [note, setNote] = useState(''), [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [receipt, setReceipt] = useState<ReportReceipt | null>(null);
  const requestId = useRef(''), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    requestId.current = answer ? createId() : '';
    setReason(null); setExcerpt(answer ? initialExcerpt(answer.answer) : ''); setNote(''); setConsent(false);
    setBusy(false); setError(''); setReceipt(null);
  }, [answer?.turnId]);
  const truncated = !!answer && answer.answer.trim().length > REPORT_LIMITS.excerptChars;
  const submit = async () => {
    if (!answer || busy) return;
    if (!api) { setError(errorText('UNAVAILABLE', t)); return; }
    setBusy(true); setError('');
    try {
      const payload = buildReport({ clientReportId: requestId.current, reason, excerpt, note, model: answer.model, consent });
      const result = await api.submit(payload);
      if (alive.current) setReceipt(result);
    } catch (cause) {
      if (alive.current) setError(errorText(cause instanceof ReportError ? cause.code : 'UNAVAILABLE', t));
    } finally { if (alive.current) setBusy(false); }
  };
  return <KeyboardSafeDialog visible={!!answer} busy={busy} onClose={onClose} actions={receipt
    ? <Button contentStyle={{ minHeight: 48 }} onPress={onClose}>{t('Close', 'Đóng')}</Button>
    : <>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={onClose}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} loading={busy} disabled={busy || !consent || !reason || !excerpt.trim()} onPress={() => void submit()}>
        {t('Send report', 'Gửi báo cáo')}
      </Button>
    </>}>
    <Text variant="titleLarge">{t('Report this answer', 'Báo cáo câu trả lời')}</Text>
    {receipt ? <View style={{ gap: 8 }} accessibilityLiveRegion="polite">
      <Text>{t('Report received. Keep this code if you contact support:', 'Đã nhận báo cáo. Giữ mã này nếu bạn cần liên hệ hỗ trợ:')}</Text>
      <Text variant="headlineSmall" selectable>{receipt.receiptId}</Text>
      <Text>{t('The answer stays on this device. Reviewers see only the excerpt and reason.', 'Câu trả lời vẫn ở trên máy. Người kiểm duyệt chỉ thấy đoạn trích và lý do.')}</Text>
    </View> : <View style={{ gap: 8 }}>
      <RadioButton.Group value={reason ?? ''} onValueChange={value => setReason(value as ReportReason)}>
        {reasons(t).map(([value, label]) => <RadioButton.Item key={value} value={value} label={label} disabled={busy} />)}
      </RadioButton.Group>
      <TextInput mode="outlined" multiline label={t('Excerpt to send', 'Đoạn trích sẽ gửi')} value={excerpt} disabled={busy}
        maxLength={REPORT_LIMITS.excerptChars} onChangeText={setExcerpt} accessibilityLabel={t('Excerpt to send', 'Đoạn trích sẽ gửi')} />
      <HelperText type="info" visible>{truncated
        ? t('Only the first 4,000 characters are included. You can shorten it or remove personal details.', 'Chỉ gồm 4.000 ký tự đầu. Bạn có thể cắt bớt hoặc xóa thông tin cá nhân.')
        : t('You can shorten it or remove personal details.', 'Bạn có thể cắt bớt hoặc xóa thông tin cá nhân.')}</HelperText>
      <TextInput mode="outlined" multiline label={t('Note (optional)', 'Ghi chú (không bắt buộc)')} value={note} disabled={busy}
        maxLength={REPORT_LIMITS.noteChars} onChangeText={setNote} accessibilityLabel={t('Note (optional)', 'Ghi chú (không bắt buộc)')} />
      <Checkbox.Item disabled={busy} status={consent ? 'checked' : 'unchecked'} onPress={() => setConsent(!consent)}
        label={t('Send this excerpt, reason and note to Lens for review. Your question and the rest of the chat are not sent. Kept up to 90 days.',
          'Gửi đoạn trích, lý do và ghi chú này tới Lens để kiểm duyệt. Câu hỏi và phần còn lại của cuộc trò chuyện không được gửi. Lưu tối đa 90 ngày.')} />
      {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    </View>}
  </KeyboardSafeDialog>;
}
