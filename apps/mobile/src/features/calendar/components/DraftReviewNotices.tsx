import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { parseDate, type CalendarDraft } from '../model/calendar-model';
import { nextRepeatDate, type RepeatRule } from '../model/calendar-options';
import { withRepeatEnd, type DraftReviewNotes } from '../model/draft-review';
import { suggestTitleMarks } from '../model/title-marks';
import { repeatLabel } from './EventOptions';

function useDateLabel() {
  const { language } = usePreferences();
  return (date: string) => parseDate(date)?.toLocaleDateString(language === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) || date;
}
function Notice({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return <View style={{ flexDirection: 'row', gap: 8, padding: 12, borderRadius: 14, backgroundColor: theme.colors.primaryContainer }}>
    <AppIcon name="information-outline" size={20} color={theme.colors.onPrimaryContainer} />
    <View style={{ flex: 1, gap: 4 }}>{children}</View>
  </View>;
}

/** Advisory only: disappears for a field as soon as the user changes it. */
export function SourceMismatchNotice({ notes, draft }: { notes?: DraftReviewNotes | null; draft: CalendarDraft }) {
  const { t } = usePreferences(), theme = useTheme(), [expanded, setExpanded] = useState(false);
  if (!notes) return null;
  const initial = notes.extracted;
  const date = notes.warnings.includes('DATE_NOT_IN_SOURCE') && (!initial || initial.date === draft.date && initial.endDate === (draft.endDate ?? draft.date));
  const time = notes.warnings.includes('TIME_NOT_IN_SOURCE') && !draft.allDay && (!initial || initial.start === draft.start && initial.end === draft.end);
  if (!date && !time) return null;
  const color = theme.colors.onPrimaryContainer;
  return <Notice>
    <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color }}>{date && time
      ? t('Check the date and time. They were not found in the source.', 'Kiểm tra ngày và giờ. Không tìm thấy trong nguồn.')
      : date ? t('Check the date. It was not found in the source.', 'Kiểm tra ngày. Không tìm thấy trong nguồn.')
        : t('Check the time. It was not found in the source.', 'Kiểm tra giờ. Không tìm thấy trong nguồn.')}</Text>
    {!!notes.quote && <Pressable accessibilityRole="button" accessibilityLabel={t('Source text', 'Đoạn trích nguồn')} accessibilityState={{ expanded }}
      onPress={() => setExpanded(value => !value)} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text variant="bodySmall" numberOfLines={expanded ? undefined : 2} style={{ color, fontStyle: 'italic' }}>“{notes.quote}”</Text>
    </Pressable>}
  </Notice>;
}

/** Only for a title the person has not touched. Nothing changes until they press the button. */
export function TitleMarksNotice({ title, disabled, onApply }: { title: string; disabled?: boolean; onApply(title: string): void }) {
  const { t } = usePreferences(), theme = useTheme(), suggestion = suggestTitleMarks(title), color = theme.colors.onPrimaryContainer;
  if (!suggestion) return null;
  const words = suggestion.changes.map(change => `“${change.from}”`).join(', ');
  return <Notice>
    <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color }}>{t(`Check the accents in ${words}.`, `Kiểm tra dấu ở ${words}.`)}</Text>
    <Button mode="outlined" disabled={disabled} onPress={() => onApply(suggestion.title)}>{t(`Change to “${suggestion.title}”`, `Đổi thành “${suggestion.title}”`)}</Button>
  </Notice>;
}

export function RepeatReviewNotice({ notes, draft, disabled, onApply }: { notes?: DraftReviewNotes | null; draft: CalendarDraft; disabled?: boolean; onApply(rule: RepeatRule, date: string): void }) {
  const { t } = usePreferences(), theme = useTheme(), label = useDateLabel(), { language } = usePreferences();
  if (!notes?.warnings.includes('RECURRENCE_NEEDS_REVIEW') || draft.recurrence) return null;
  const rule = notes.proposedRepeat, aligned = rule && nextRepeatDate(rule, draft.date);
  const color = theme.colors.onPrimaryContainer;
  return <Notice>
    <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color }}>{rule
      ? t('The proposed repeat does not match the start date. Only one event will be created.', 'Lịch lặp được đề xuất không khớp ngày bắt đầu. Chỉ tạo một sự kiện.')
      : t('This repeat cannot be set up automatically. Only one event will be created unless you choose a repeat.', 'Chưa đặt được kiểu lặp này. Chỉ tạo một sự kiện nếu bạn không chọn lịch lặp.')}</Text>
    {rule && <Text variant="bodySmall" style={{ color }}>{repeatLabel(rule, language === 'vi')}</Text>}
    {rule && aligned && <Button mode="outlined" disabled={disabled} onPress={() => onApply(rule, aligned)}>
      {t(`Start on ${label(aligned)} and repeat`, `Bắt đầu ${label(aligned)} và lặp lại`)}</Button>}
  </Notice>;
}

/** Always states the end, including when there is none. */
export function RepeatSummary({ rule }: { rule?: RepeatRule | null }) {
  const { t, language } = usePreferences(), theme = useTheme(), label = useDateLabel();
  if (!rule) return null;
  const end = rule.until ? t(`until ${label(rule.until)}`, `đến ${label(rule.until)}`) : rule.count ? t(`${rule.count} times`, `${rule.count} lần`) : t('no end date', 'không có ngày kết thúc');
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
    <AppIcon name="refresh" size={18} color={theme.colors.primary} />
    <Text variant="bodyMedium" style={{ flex: 1, color: theme.colors.primary, fontWeight: '600' }}>{t('Repeats', 'Lặp lại')}: {repeatLabel(withRepeatEnd(rule), language === 'vi')} · {end}</Text>
  </View>;
}

export function RepeatEnd({ rule, noEndWarning, disabled, onChange, onPickDate }: { rule?: RepeatRule | null; noEndWarning?: boolean; disabled?: boolean; onChange(rule: RepeatRule): void; onPickDate(): void }) {
  const { t } = usePreferences(), theme = useTheme(), label = useDateLabel();
  if (!rule) return null;
  const never = !rule.until && !rule.count;
  const choice = (text: string, name: string, selected: boolean, onPress: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={name}
    accessibilityState={{ selected, disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ flexGrow: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 16, borderWidth: 1,
      borderColor: selected ? theme.colors.primary : theme.colors.outlineVariant, backgroundColor: selected ? theme.colors.secondaryContainer : theme.colors.surface, opacity: disabled ? .5 : pressed ? .8 : 1 })}>
    <Text variant="labelLarge" style={{ color: selected ? theme.colors.onSecondaryContainer : theme.colors.primary }}>{text}</Text>
  </Pressable>;
  return <View style={{ gap: 6 }}>
    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('Ends', 'Kết thúc lặp')}{rule.count ? ` · ${t(`after ${rule.count} times`, `sau ${rule.count} lần`)}` : ''}</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {choice(t('Never', 'Không kết thúc'), t('Repeat never ends', 'Lặp không kết thúc'), never, () => onChange(withRepeatEnd(rule)))}
      {choice(rule.until ? label(rule.until) : t('On date', 'Vào ngày'), t('Choose repeat end date', 'Chọn ngày kết thúc lặp'), Boolean(rule.until), onPickDate)}
    </View>
    {never && noEndWarning && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('The source gives no end date. Set one if the repeat should stop.', 'Nguồn không ghi ngày kết thúc. Hãy chọn ngày nếu lịch cần dừng.')}</Text>}
  </View>;
}
