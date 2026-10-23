import { useState } from 'react';
import { View } from 'react-native';
import { Button, Text, TextInput } from 'react-native-paper';
import { useNavigation } from '@react-navigation/native';
import { randomUUID, digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { createCalendarAction } from '../features/calendar/contracts';
import type { CloudJobAction } from '../features/document-jobs/contracts';
import { assertCalendarDocumentSource, type CalendarDocumentOutput } from './calendar-document';
import { useLocalFeatures } from './FeatureRuntimeProvider';

export function CalendarJobResult({ jobId, action }: { jobId: string; action: CloudJobAction }) {
  const root = useLocalFeatures(), navigation = useNavigation(), feedback = useFeedback(), { t } = usePreferences();
  const [result, setResult] = useState<CalendarDocumentOutput | null>(null), [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ title: string; date: string; start: string; end: string; endDate: string; allDay: boolean } | null>(null);
  const check = async () => {
    const value = await action.result(jobId);
    if (value.output.kind !== 'calendar-drafts' || !root.features?.isCurrent()) throw new Error('JOB_UNAVAILABLE');
    const content = await root.features.documents.select(value.output.source.documentId, value.output.source.documentVersion, value.output.source.pages);
    await assertCalendarDocumentSource(value.output, content, text => digestStringAsync(CryptoDigestAlgorithm.SHA256, text));
    if (!root.features.isCurrent()) throw new Error('SESSION_CHANGED');
    return value.output;
  };
  const error = () => feedback.show(t('Result unavailable or source changed. No event was saved.', 'Kết quả không khả dụng hoặc nguồn đã thay đổi. Chưa lưu sự kiện nào.'), 'error');
  const read = async () => { setBusy(true); try { setResult(await check()); } catch { error(); } finally { setBusy(false); } };
  return <View style={{ gap: 8 }}>
    <Button disabled={busy} loading={busy} onPress={() => { void read(); }}>{t('Review extracted drafts', 'Xem bản nháp đã trích')}</Button>
    <KeyboardSafeDialog visible={!!result && !draft} busy={busy} onClose={() => setResult(null)} actions={<Button onPress={() => setResult(null)}>{t('Close', 'Đóng')}</Button>}>
      <Text variant="titleLarge">{t('Calendar proposals — not saved', 'Đề xuất lịch — chưa lưu')}</Text>
      <Text>{result?.provider} · {result?.model} · {result?.timezone}</Text>
      <Text>{t('Check source, dates and completeness before saving each event.', 'Kiểm tra nguồn, ngày giờ và độ đầy đủ trước khi lưu từng sự kiện.')}</Text>
      {!result?.drafts.length && <Text>{t('No events found. Review the original text.', 'Không tìm thấy sự kiện. Hãy kiểm tra văn bản gốc.')}</Text>}
      {result?.truncated && <Text>{t('Limit reached. Select fewer pages; this is not the full document.', 'Đã chạm giới hạn. Chọn ít trang hơn; đây không phải toàn bộ tài liệu.')}</Text>}
      {result?.drafts.map(d => <View key={d.draftId} style={{ gap: 4 }}>
        <Text variant="titleMedium">{d.title}</Text><Text>{d.date ?? '?'} · {d.start ?? '?'} – {d.end ?? '?'}</Text>
        {d.status === 'needs_input' && <Text>{t('Missing or ambiguous fields: ', 'Thiếu hoặc mơ hồ: ')}{d.missingFields.join(', ')}</Text>}
        {d.sourceRefs.map((ref, i) => <Text selectable key={i}>{t('Page ', 'Trang ')}{ref.page}: {ref.quote}</Text>)}
        <Button onPress={() => setDraft({ title: d.title, date: d.date ?? '', start: d.start ?? '', end: d.end ?? '', endDate: d.endDate ?? '', allDay: d.allDay })}>{t('Edit and review', 'Chỉnh và xem lại')}</Button>
      </View>)}
    </KeyboardSafeDialog>
    <KeyboardSafeDialog visible={!!draft} busy={busy} onClose={() => setDraft(null)} actions={<>
      <Button onPress={() => setDraft(null)}>{t('Back', 'Quay lại')}</Button>
      <Button disabled={busy} onPress={() => { void (async () => {
        setBusy(true); try {
          await check(); if (!draft || !root.features?.isCurrent()) throw new Error('SESSION_CHANGED');
          const calendar = createCalendarAction({ currentSession: () => root.features?.isCurrent() ? `${root.features.ownerId}:${root.features.epoch}` : null,
            openReview: review => { root.setCalendarReview(review); navigation.navigate('Calendar' as never); } });
          await calendar.openDraft({ version: 2, requestId: randomUUID(), draft: { ...draft, start: draft.allDay ? '00:00' : draft.start, end: draft.allDay ? '00:00' : draft.end } });
          setDraft(null); setResult(null);
        } catch { feedback.show(t('Check required fields/date/time and source. No event was saved.', 'Kiểm tra trường bắt buộc/ngày giờ và nguồn. Chưa lưu sự kiện nào.'), 'error'); }
        finally { setBusy(false); }
      })(); }}>{t('Choose calendar and confirm', 'Chọn lịch và xác nhận')}</Button>
    </>}>
      <Text variant="titleLarge">{t('Complete draft fields', 'Hoàn thiện bản nháp')}</Text>
      <Text>{t('Times use the destination calendar timezone; verify it in the next form.', 'Giờ dùng múi giờ của lịch đích; kiểm tra lại ở form kế tiếp.')}{result ? ` ${t('Source timezone: ', 'Múi giờ nguồn: ')}${result.timezone}` : ''}</Text>
      {(['title', 'date', 'start', 'end', 'endDate'] as const).filter(key => !draft?.allDay || !['start', 'end'].includes(key)).map(key =>
        <TextInput key={key} label={{ title: t('Title', 'Tiêu đề'), date: t('Start date YYYY-MM-DD', 'Ngày bắt đầu YYYY-MM-DD'), start: t('Start HH:mm', 'Bắt đầu HH:mm'), end: t('End HH:mm', 'Kết thúc HH:mm'), endDate: t('End date YYYY-MM-DD', 'Ngày kết thúc YYYY-MM-DD') }[key]}
          value={draft?.[key] ?? ''} onChangeText={value => setDraft(old => old ? { ...old, [key]: value } : null)} />)}
    </KeyboardSafeDialog>
  </View>;
}
