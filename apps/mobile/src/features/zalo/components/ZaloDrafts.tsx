import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { randomUUID } from 'expo-crypto';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { useAuth } from '../../auth/context/AuthProvider';
import { RepeatSummary } from '../../calendar/components/DraftReviewNotices';
import type { CalendarEditorRequest } from '../../calendar/contracts';
import { parseDate } from '../../calendar/model/calendar-model';
import { usePushTarget } from '../../notifications/PushTargetProvider';
import { useZaloDrafts } from '../hooks/useZalo';
import { zaloReview, type ZaloDraft } from '../services/zalo-api';

/** `editing`: a calendar form or dialog is open, so a tapped notification must not replace it. */
type Props = { current: CalendarEditorRequest | null; editing?: boolean; onReview(request: CalendarEditorRequest): void };
export function ZaloDrafts(props: Props) {
  const { manager, user } = useAuth();
  return user ? <Drafts key={`${user.id}:${manager.sessionEpoch}`} {...props} /> : null;
}
function Drafts({ current, editing = false, onReview }: Props) {
  const { items, failed, load, remove, ledger, request, settle, fresh } = useZaloDrafts(), push = usePushTarget(), feedback = useFeedback(), { t, language } = usePreferences(), theme = useTheme(), { colors } = theme;
  const [open, setOpen] = useState(false), [confirming, setConfirming] = useState<string | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState<'remove' | 'busy' | null>(null);
  const close = () => { if (!busy) { setOpen(false); setConfirming(null); setNotice(null); } };
  const day = (date: string) => parseDate(date)?.toLocaleDateString(language === 'vi' ? 'vi-VN' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) || date;
  const dismiss = async (id: string) => { setBusy(true); setNotice(null); const done = await remove(id); setBusy(false); if (done) setConfirming(null); else setNotice('remove'); };
  const review = (item: ZaloDraft) => {
    if (ledger.state(item.id) === 'saved') return;
    // Never replace a different draft the user has not finished yet.
    if (current && !ledger.owns(current.requestId)) { setNotice('busy'); return; }
    const next = zaloReview(item, ledger.begin(item.id, item.expiresAt, randomUUID));
    close(); onReview(next);
  };
  // A tapped notification only names a draft. It opens after this account's own list has been fetched again.
  const target = push.draft;
  useEffect(() => { if (target) request(); }, [target, request]);
  useEffect(() => { if (push.arrivals) void load(); }, [push.arrivals, load]);
  useEffect(() => {
    if (!target || !fresh) return;
    settle(); push.draftDone(target.seq);
    const item = items.find(row => row.id === target.draftId);
    if (!item && (target.single || !items.length)) feedback.show(t('This Zalo schedule was already saved, removed or has expired.', 'Lịch từ Zalo này đã được lưu, đã xóa hoặc hết hạn.'), 'info');
    else if (editing) feedback.show(t('Finish what is open in Calendar first. The draft is waiting under From Zalo.', 'Hãy làm xong phần đang mở trong Lịch trước. Bản nháp vẫn nằm trong mục Từ Zalo.'), 'info');
    else if (item && target.single && ledger.state(item.id) !== 'saving' && (!current || ledger.owns(current.requestId))) review(item);
    else { setConfirming(null); setNotice(null); setOpen(true); }
  }, [target, fresh]);
  if (!items.length) return failed ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Text variant="bodySmall" accessibilityLiveRegion="polite" style={{ flex: 1, color: colors.onSurfaceVariant }}>{t('Could not load Zalo drafts.', 'Chưa tải được bản nháp từ Zalo.')}</Text>
    <Button compact accessibilityLabel={t('Retry Zalo drafts', 'Tải lại bản nháp Zalo')} onPress={() => void load()}>{t('Retry', 'Thử lại')}</Button>
  </View> : null;
  const label = t(`From Zalo (${items.length})`, `Từ Zalo (${items.length})`), button = { minHeight: 48 };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => setOpen(true)}
      style={({ pressed }) => ({ ...surfaceDepth(theme.dark, pressed ? 'field' : 'control'), minHeight: 48, borderRadius: 14, paddingHorizontal: 12, gap: 8, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.outlineVariant, backgroundColor: colors.surfaceVariant })}>
      <AppIcon name="chat-outline" size={20} color={colors.primary} />
      <Text style={{ flex: 1, color: colors.primary, fontWeight: '600' }}>{label}</Text>
      <AppIcon name="chevron-right" size={18} color={colors.primary} />
    </Pressable>
    <KeyboardSafeDialog visible={open} busy={busy} onClose={close} placement="bottom" actions={<Button contentStyle={button} disabled={busy} onPress={close}>{t('Close', 'Đóng')}</Button>}>
      <Text variant="titleLarge" accessibilityRole="header">{label}</Text>
      <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t('Not saved yet. Review each one before saving.', 'Chưa lưu. Hãy kiểm tra từng lịch trước khi lưu.')}</Text>
      {(notice || failed) && <Text accessibilityRole="alert" style={{ color: colors.error }}>{notice === 'busy' ? t('Finish the calendar draft you already opened first.', 'Hãy hoàn tất bản nháp lịch đang mở trước.')
        : notice === 'remove' ? t('Could not remove the draft. Try again.', 'Chưa xóa được bản nháp. Hãy thử lại.') : t('Could not refresh. This list may be out of date.', 'Chưa cập nhật được. Danh sách có thể đã cũ.')}</Text>}
      {items.map(item => { const { draft } = item, unconfirmed = ledger.state(item.id) === 'saving', last = draft.endDate && draft.endDate !== draft.date ? ` – ${day(draft.endDate)}` : '';
        return <View key={item.id} style={{ padding: 14, gap: 6, borderRadius: 16, backgroundColor: colors.surfaceVariant }}>
          <Text variant="titleMedium">{draft.title}</Text>
          {!!item.sharedBy && <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t(`Shared by ${item.sharedBy} in a Zalo group`, `${item.sharedBy} gửi từ nhóm Zalo`)}</Text>}
          <Text>{day(draft.date)}{last}</Text>
          <Text>{draft.allDay ? t('All day', 'Cả ngày') : draft.start ? `${draft.start} – ${draft.end}` : t('Time to confirm', 'Cần xác nhận giờ')}</Text>
          {!!draft.location && <Text>{t('Location or room', 'Địa điểm hoặc phòng')}: {draft.location}</Text>}
          <RepeatSummary rule={draft.recurrence} />
          {item.notes?.warnings.some(code => code !== 'RECURRENCE_NO_END') && <Text variant="bodySmall" style={{ color: colors.primary }}>{t('Some details need checking.', 'Có thông tin cần kiểm tra.')}</Text>}
          {item.approved && !unconfirmed && <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t('You confirmed this in Zalo. Tap Review to choose where to save it.', 'Bạn đã xác nhận trên Zalo. Bấm Kiểm tra để chọn nơi lưu.')}</Text>}
          {unconfirmed && <Text variant="bodySmall" style={{ color: colors.error }}>{t('A save was not confirmed. Check your calendar first.', 'Lần lưu trước chưa được xác nhận. Hãy xem lịch trước.')}</Text>}
          {confirming === item.id ? <>
            <Text>{t('Remove this draft?', 'Xóa bản nháp này?')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
              <Button disabled={busy} contentStyle={button} onPress={() => setConfirming(null)}>{t('Keep', 'Giữ lại')}</Button>
              <Button mode="contained" buttonColor={colors.error} textColor={colors.onError} disabled={busy} loading={busy} contentStyle={button} onPress={() => void dismiss(item.id)}>{t('Remove', 'Xóa')}</Button>
            </View>
          </> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <Button disabled={busy} contentStyle={button} accessibilityLabel={`${t('Dismiss', 'Bỏ qua')} ${draft.title}`} onPress={() => { setNotice(null); setConfirming(item.id); }}>{t('Dismiss', 'Bỏ qua')}</Button>
            <Button mode="contained" disabled={busy} contentStyle={button} accessibilityLabel={`${t('Review', 'Kiểm tra')} ${draft.title}`} onPress={() => review(item)}>{unconfirmed ? t('Review again', 'Kiểm tra lại') : t('Review', 'Kiểm tra')}</Button>
          </View>}
        </View>; })}
    </KeyboardSafeDialog>
  </>;
}
