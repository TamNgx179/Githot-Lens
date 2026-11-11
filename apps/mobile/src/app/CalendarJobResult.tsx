import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, IconButton, Switch, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../shared/components/DepthControls';
import { useNavigation } from '@react-navigation/native';
import { randomUUID, digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import type { CloudJobAction } from '../features/document-jobs/contracts';
import { assertCalendarDocumentSource, type CalendarDocumentOutput } from './calendar-document';
import { useLocalFeatures } from './FeatureRuntimeProvider';
import { appTimezone, wallInstant, zonedParts } from '../shared/preferences/timezone';

import { CalendarDialog } from '../features/calendar/components/CalendarDialog';
import { DatePicker, TimePicker } from '../features/calendar/components/CalendarPickers';
import { RepeatDropdown } from '../features/calendar/components/EventOptions';
import { nextCalendarDate } from '../features/calendar/model/calendar-options';
import { parseDate, validateDraft, type CalendarDraft } from '../features/calendar/model/calendar-model';

export function CalendarJobResult({ jobId, action, reviewRequest = 0, inline = false, onDismiss, onHandoff, onUseDocument }: {
  jobId: string; action: CloudJobAction; reviewRequest?: number; inline?: boolean;
  onDismiss?: () => void; onHandoff?: () => void; onUseDocument?: () => void;
}) {
  const root = useLocalFeatures(), navigation = useNavigation(), feedback = useFeedback(), { t } = usePreferences();
  const { colors } = useTheme();
  type Proposal = CalendarDocumentOutput['drafts'][number];
  const [edit, setEdit] = useState<{ original: Proposal; draft: CalendarDraft; timezone: string } | null>(null);
  const [field, setField] = useState<'date' | 'endDate' | 'start' | 'end' | null>(null);
  const [editError, setEditError] = useState('');
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [result, setResult] = useState<CalendarDocumentOutput | null>(null), [busy, setBusy] = useState(false);
  const check = async () => {
    const value = await action.result(jobId);
    if (value.output.kind !== 'calendar-drafts' || !root.features?.isCurrent()) throw new Error('JOB_UNAVAILABLE');
    const content = await root.features.documents.select(value.output.source.documentId, value.output.source.documentVersion, value.output.source.pages);
    await assertCalendarDocumentSource(value.output, content, text => digestStringAsync(CryptoDigestAlgorithm.SHA256, text));
    if (!root.features.isCurrent()) throw new Error('SESSION_CHANGED');
    return value.output;
  };
  const error = () => feedback.show(t('Result unavailable or source changed. No event was saved.', 'Kết quả không khả dụng hoặc nguồn đã thay đổi. Chưa lưu sự kiện nào.'), 'error');
  const read = async () => { setResult(null); setEdit(null); setField(null); setEditError(''); setSourceId(null); setBusy(true); try { setResult(await check()); } catch { error(); onDismiss?.(); } finally { setBusy(false); } };
  // Only the caller's explicit review gesture supplies a request; notifications never do.
  useEffect(() => { if (reviewRequest > 0) void read(); }, [reviewRequest]);
  const close = () => {
    if (field) { setField(null); return; }
    if (edit) { setEdit(null); return; }
    setResult(null); onDismiss?.();
  };
  const openEditor = (proposal: Proposal) => {
    try {
      if (!result) return;
      const latest = result;
      const zone = appTimezone();
      let date = proposal.date ?? '', endDate = proposal.endDate ?? '';
      let start = proposal.start ?? '', end = proposal.end ?? '';
      if (!proposal.allDay && latest.timezone !== zone) {
        const convertedStart = date && start ? zonedParts(wallInstant(date, start, latest.timezone), zone) : null;
        const convertedEnd = endDate && end ? zonedParts(wallInstant(endDate, end, latest.timezone), zone) : null;
        date = convertedStart?.date ?? '';
        start = convertedStart?.time ?? '';
        endDate = convertedEnd?.date ?? '';
        end = convertedEnd?.time ?? '';
      }
      setEdit({ original: proposal, timezone: zone, draft: { title: proposal.title, date, endDate, start, end, allDay: proposal.allDay } });
      setEditError('');
    } catch { error(); }
  };
  const update = (changes: Partial<CalendarDraft>) => {
    setEditError('');
    setEdit(current => current ? { ...current, draft: { ...current.draft, ...changes } } : null);
  };
  const apply = async () => {
    if (!edit || busy) return;
    if (Object.keys(validateDraft(edit.draft)).length) {
      setEditError(t('Check the title, dates and times.', 'Kiểm tra lại tiêu đề, ngày và giờ.'));
      return;
    }
    setBusy(true);
    try {
      const latest = await check();
      const proposal = latest.drafts.find(item => item.draftId === edit.original.draftId);
      if (!proposal || JSON.stringify(proposal) !== JSON.stringify(edit.original) || !root.features?.isCurrent()) throw new Error('JOB_UNAVAILABLE');
      if (edit.timezone !== appTimezone()) {
        setEditError(t('The app time zone changed. Reopen the draft to review its times.', 'Múi giờ đã đổi. Mở lại bản nháp để kiểm tra giờ.'));
        return;
      }
      root.setCalendarReview({ source: 'document', requestId: randomUUID(), draft: edit.draft });
      setEdit(null); setResult(null);
      onHandoff?.();
      navigation.navigate('Calendar' as never);
    } catch {
      setEditError(t('The source or result is unavailable. Try again.', 'Chưa tải được nguồn hoặc kết quả. Hãy thử lại.'));
      error();
    } finally { setBusy(false); }
  };
  const actions = edit && !field ? <Button mode="contained" disabled={busy} loading={busy}
        onPress={() => void apply()}>{t('Apply to Calendar', 'Áp dụng sang Lịch')}</Button> : null;
  const content = <>
      {edit && field ? (field === 'date' || field === 'endDate'
        ? <DatePicker key={field} value={edit.draft[field] || edit.draft.date || zonedParts(Date.now(), edit.timezone).date}
          onCancel={() => setField(null)} onConfirm={value => { update({ [field]: value }); setField(null); }} />
        : <TimePicker key={field} value={edit.draft[field] || (field === 'start' ? '09:00' : '10:00')}
          label={field === 'start' ? t('Start time', 'Giờ bắt đầu') : t('End time', 'Giờ kết thúc')}
          onCancel={() => setField(null)} onConfirm={value => { update({ [field]: value }); setField(null); }} />) : <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="titleLarge" accessibilityRole="header">{edit ? t('Edit draft', 'Chỉnh bản nháp') : t('Calendar drafts', 'Bản nháp lịch')}</Text>
          {!edit && <Text variant="labelMedium" style={{ color: colors.primary }}>{t('Not saved', 'Chưa lưu')}</Text>}
        </View>
        <IconButton icon={edit ? 'arrow-left' : 'close'} style={{ margin: 0, width: 48, height: 48 }}
          accessibilityLabel={edit ? t('Back to draft', 'Về bản nháp') : t('Close', 'Đóng')} disabled={busy} onPress={close} />
      </View>
      {edit ? <>
        <TextInput mode="outlined" label={t('Title', 'Tiêu đề')} value={edit.draft.title} disabled={busy} onChangeText={title => update({ title })} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text>{t('All day', 'Cả ngày')}</Text>
          <Switch value={!!edit.draft.allDay} disabled={busy} accessibilityLabel={t('All day', 'Cả ngày')} onValueChange={allDay => update({ allDay })} />
        </View>
        {([['date', 'endDate'], ['start', 'end']] as const).map(([first, last]) =>
          (!edit.draft.allDay || first === 'date') && <View key={first} style={{ flexDirection: 'row', borderWidth: 1,
            borderColor: colors.outline, borderRadius: 12, backgroundColor: first === 'start' ? colors.surfaceVariant : colors.surface }}>
            {[first, last].map((key, index) => {
              const label = { date: t('Start date', 'Ngày bắt đầu'), endDate: t('End date', 'Ngày kết thúc'),
                start: t('Start time', 'Giờ bắt đầu'), end: t('End time', 'Giờ kết thúc') }[key];
              return <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} disabled={busy}
                onPress={() => setField(key)} style={{ flex: 1, minHeight: 68, padding: 12, gap: 6,
                  borderLeftWidth: index, borderLeftColor: colors.outlineVariant }}>
                <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{label}</Text>
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                  {first === 'date' && <Icon source="calendar-outline" color={colors.primary} size={18} />}
                  <Text style={{ flex: 1, color: colors.primary }}>{edit.draft[key] || (first === 'date' ? t('Choose date', 'Chọn ngày') : t('Choose time', 'Chọn giờ'))}</Text>
                </View>
              </Pressable>;
            })}
          </View>)}
        {parseDate(edit.draft.date) && <RepeatDropdown date={edit.draft.date} value={edit.draft.recurrence} disabled={busy}
          onConfirm={(recurrence, date) => {
            const previous = edit.draft.date;
            const offset = Math.round((Date.parse(date) - Date.parse(previous)) / 86400000);
            const endDate = edit.draft.endDate;
            update({ recurrence, date, endDate: endDate && parseDate(endDate) ? nextCalendarDate(endDate, offset) : endDate });
          }} />}
        {!!editError && <Text accessibilityRole="alert" style={{ color: colors.error }}>{editError}</Text>}
        <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>
          {t('Choose the destination and confirm in Calendar.', 'Chọn lịch đích và xác nhận ở tab Lịch.')}
        </Text>
      </> : <>
      {!result && <Text accessibilityLiveRegion="polite">{t('Loading drafts…', 'Đang tải bản nháp…')}</Text>}
      {result && !result.drafts.length && <Text>{t('No events found. Review the original text.', 'Không tìm thấy sự kiện. Hãy kiểm tra văn bản gốc.')}</Text>}
      {result?.truncated && <Text>{t('Select fewer pages to review all results.', 'Chọn ít trang hơn để xem đủ kết quả.')}</Text>}
      {result?.drafts.map(item => <View key={item.draftId} style={{ padding: 16, gap: 10, borderRadius: 16, backgroundColor: colors.surfaceVariant }}>
        <Text variant="titleLarge">{item.title}</Text>
        <Text>{item.date ? [item.date, item.endDate !== item.date && item.endDate].filter(Boolean).join(' – ') : t('Date to confirm', 'Cần xác nhận ngày')}</Text>
        <Text>{item.allDay ? t('All day', 'Cả ngày') : [item.start, item.end].filter(Boolean).join(' – ') || t('Time to confirm', 'Cần xác nhận giờ')}</Text>
        {!item.allDay && <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{result.timezone}</Text>}
        {item.status === 'needs_input' && <Text variant="bodySmall" style={{ color: colors.error }}>
          {t('Review the missing date or time before continuing.', 'Kiểm tra ngày giờ còn thiếu trước khi tiếp tục.')}
        </Text>}
        {!!item.sourceRefs.length && <Button compact icon={sourceId === item.draftId ? 'chevron-up' : 'chevron-down'}
          style={{ alignSelf: 'flex-start' }} contentStyle={{ minHeight: 48 }}
          accessibilityState={{ expanded: sourceId === item.draftId }}
          onPress={() => setSourceId(sourceId === item.draftId ? null : item.draftId)}>{t('Source text', 'Đoạn trích nguồn')}</Button>}
        {sourceId === item.draftId && item.sourceRefs.map((ref, i) => <Text selectable key={i}>{t('Page ', 'Trang ')}{ref.page}: {ref.quote}</Text>)}
        <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }}
          onPress={() => openEditor(item)}>{t('Check and edit', 'Kiểm tra và chỉnh sửa')}</Button>
      </View>)}
      {result && onUseDocument && <Button contentStyle={{ minHeight: 48 }} onPress={onUseDocument}>
        {t('Use document', 'Dùng tài liệu')}
      </Button>}
      </>}
      </>}
  </>;
  return <>
    {!reviewRequest && <Button disabled={busy} loading={busy} onPress={() => { void read(); }}>{t('Review extracted drafts', 'Xem bản nháp đã trích')}</Button>}
    {edit && !inline ? <CalendarDialog onClose={close} actions={actions}
      savingLabel={busy ? t('Checking draft', 'Đang kiểm tra bản nháp') : undefined}>{content}</CalendarDialog>
      : <KeyboardSafeDialog visible={!!result || (!!reviewRequest && busy)} inline={inline} placement="bottom" busy={busy} onClose={close}
        actions={actions}>{content}</KeyboardSafeDialog>}
  </>;
}
