import { surfaceDepth } from '../../../shared/components/surface-depth';
import { useEffect, useState } from 'react';
import { Keyboard, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { AppIcon } from '../../../shared/components/AppIcon';
import { withRepeatEnd } from '../model/draft-review';
import { nextRepeatDate, type RepeatRule, type CalendarColor } from '../model/calendar-options';
import { colorColumns } from '../model/source-colors';

const weekdayName = (day: number, vi: boolean) => (vi ? ['thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy', 'Chủ nhật'] : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])[day - 1];
const ordinalName = (n: number, vi: boolean) => vi ? n === -1 ? 'cuối cùng' : `thứ ${['', 'nhất', 'hai', 'ba', 'tư', 'năm'][n]}` : n === -1 ? 'last' : ['', 'first', 'second', 'third', 'fourth', 'fifth'][n];

export function repeatLabel(rule: RepeatRule | null | undefined, vi: boolean): string {
  if (!rule) return vi ? 'Không lặp lại' : 'Does not repeat';
  const suffix = rule.count ? ` · ${rule.count} ${vi ? 'lần' : 'times'}` : rule.until ? ` · ${vi ? 'đến' : 'until'} ${rule.until.split('-').reverse().join('/')}` : '';
  if (rule.interval === 1) {
    if (rule.frequency === 'daily') return (vi ? 'Mỗi ngày' : 'Every day') + suffix;
    if (rule.frequency === 'monthly' && rule.monthDay === -1) return (vi ? 'Mỗi tháng vào ngày cuối tháng' : 'Monthly on end of month') + suffix;
    if (rule.frequency === 'monthly' && rule.ordinal) return (vi ? `Mỗi tháng vào ${weekdayName(rule.weekday!, true)} ${ordinalName(rule.ordinal, true)}` : `Monthly on the ${ordinalName(rule.ordinal, false)} ${weekdayName(rule.weekday!, false)}`) + suffix;
    if (rule.frequency === 'monthly' && rule.monthDay) return (vi ? `Mỗi tháng vào ngày ${rule.monthDay}` : `Monthly on day ${rule.monthDay}`) + suffix;
    if (rule.frequency === 'weekly' && rule.weekdays?.join(',') === '1,2,3,4,5') return (vi ? 'Ngày làm việc (thứ Hai–thứ Sáu)' : 'Every weekday (Monday–Friday)') + suffix;
    if (rule.frequency === 'weekly' && rule.weekdays?.join(',') === '6,7') return (vi ? 'Mỗi cuối tuần (thứ Bảy, Chủ nhật)' : 'Every weekend') + suffix;
    if (rule.frequency === 'weekly' && rule.weekdays?.length === 1) return (vi ? `Mỗi tuần vào ${weekdayName(rule.weekdays[0], true)}` : `Weekly on ${weekdayName(rule.weekdays[0], false)}`) + suffix;
  }
  const units = vi ? { daily: 'ngày', weekly: 'tuần', monthly: 'tháng', yearly: 'năm' } : { daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' };
  const days = rule.weekdays?.map(day => (vi ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])[day - 1]).join(', ');
  const monthly = rule.monthDay === -1 ? (vi ? 'ngày cuối tháng' : 'last calendar day') : rule.monthDay ? `${vi ? 'ngày' : 'day'} ${rule.monthDay}` : rule.ordinal ? `${weekdayName(rule.weekday!, vi)} ${ordinalName(rule.ordinal, vi)}` : '';
  return `${vi ? 'Mỗi' : 'Every'} ${rule.interval} ${units[rule.frequency]}${days ? ' · ' + days : ''}${monthly ? ' · ' + monthly : ''}${suffix}`;
}
export function RepeatDropdown({ date, value, disabled, onConfirm, onExpandedChange }: { date: string; value?: RepeatRule | null; disabled?: boolean; onConfirm: (value: RepeatRule | null, date: string) => void; onExpandedChange?: (expanded: boolean) => void }) {
  const { t, language } = usePreferences(), theme = useTheme(), vi = language === 'vi';
  const [open, setOpen] = useState(false), [pending, setPending] = useState<{ rule: RepeatRule; date: string } | null>(null);
  const [alignmentError, setAlignmentError] = useState(false);
  useEffect(() => { onExpandedChange?.(open); }, [open, onExpandedChange]);
  useEffect(() => () => onExpandedChange?.(false), [onExpandedChange]);
  const day = new Date(date + 'T12:00:00Z'), first = (day.getUTCDay() + 6) % 7 + 1;
  const options: { label: string; rule: RepeatRule | null }[] = [
    { label: t('Does not repeat', 'Không lặp lại'), rule: null },
    { label: t('Every day', 'Mỗi ngày'), rule: { frequency: 'daily', interval: 1 } },
    { label: t(`Weekly on ${weekdayName(first, false)}`, `Mỗi tuần vào ${weekdayName(first, true)}`), rule: { frequency: 'weekly', interval: 1, weekdays: [first] } },
    { label: t('Monthly on end of month', 'Mỗi tháng vào ngày cuối tháng'), rule: { frequency: 'monthly', interval: 1, monthDay: -1 } },
    { label: t(`Monthly on the ${ordinalName(Math.ceil(day.getUTCDate() / 7), false)} ${weekdayName(first, false)}`, `Mỗi tháng vào ${weekdayName(first, true)} ${ordinalName(Math.ceil(day.getUTCDate() / 7), true)}`), rule: { frequency: 'monthly', interval: 1, ordinal: Math.ceil(day.getUTCDate() / 7), weekday: first } },
    { label: t(`Monthly on day ${day.getUTCDate()}`, `Mỗi tháng vào ngày ${day.getUTCDate()}`), rule: { frequency: 'monthly', interval: 1, monthDay: day.getUTCDate() } },
    { label: t('Every weekday (Monday–Friday)', 'Ngày làm việc (thứ Hai–thứ Sáu)'), rule: { frequency: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5] } },
    { label: t('Every weekend', 'Mỗi cuối tuần (thứ Bảy, Chủ nhật)'), rule: { frequency: 'weekly', interval: 1, weekdays: [6, 7] } },
    { label: t('Every year', 'Mỗi năm'), rule: { frequency: 'yearly', interval: 1 } },
  ];
  const select = (preset: RepeatRule | null) => {
    if (!preset) { onConfirm(null, date); setOpen(false); return; }
    // Changing how often it repeats must not silently make a limited series endless.
    const rule: RepeatRule = { ...preset, ...(value?.until ? { until: value.until } : value?.count ? { count: value.count } : {}) };
    setAlignmentError(false);
    const aligned = nextRepeatDate(rule, date);
    if (!aligned) { setAlignmentError(true); return; }
    if (aligned !== date) setPending({ rule, date: aligned }); else { onConfirm(rule, date); setOpen(false); }
  };
  return <View style={{ gap: 6 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={repeatLabel(value, vi)} accessibilityState={{ expanded: open, disabled }} disabled={disabled} onPress={() => { Keyboard.dismiss(); setOpen(!open); setPending(null); setAlignmentError(false); }}
      style={{ ...surfaceDepth(theme.dark, open ? 'field' : 'control'), minHeight: 50, padding: 12, borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1, color: theme.colors.onSurface }}>{repeatLabel(value, vi)}</Text><AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.onSurfaceVariant} />
    </Pressable>
    {alignmentError && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{t('No matching start date within the supported range. Choose another date.', 'Không có ngày bắt đầu phù hợp trong phạm vi hỗ trợ. Vui lòng chọn ngày khác.')}</Text>}
    {open && <View style={{ ...surfaceDepth(theme.dark, 'card'), borderRadius: 12, borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surface, overflow: 'hidden' }}>
      {pending ? <View style={{ padding: 12, gap: 8 }}>
        <Text>{t(`This rule starts on ${pending.date}. Move the start date and keep the event duration?`, `Quy tắc này bắt đầu vào ${pending.date}. Đổi ngày bắt đầu và giữ nguyên độ dài sự kiện?`)}</Text>
        <Button mode="contained" onPress={() => { onConfirm(pending.rule, pending.date); setPending(null); setOpen(false); }}>{t('Change date and apply', 'Đổi ngày và áp dụng')}</Button>
        <Button onPress={() => setPending(null)}>{t('Cancel', 'Hủy')}</Button>
      </View> : <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 320 }}>
        {options.map(option => {
          const selected = JSON.stringify(value ? withRepeatEnd(value) : null) === JSON.stringify(option.rule);
          return <Pressable key={option.label} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => select(option.rule)}
            style={{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: selected ? theme.colors.secondaryContainer : theme.colors.surface }}>
            <Text style={{ flex: 1, color: theme.colors.onSurface }}>{option.label}</Text>{selected && <AppIcon name="check" size={20} color={theme.colors.primary} />}
          </Pressable>;
        })}
        <Button contentStyle={{ minHeight: 48 }} onPress={() => setOpen(false)}>{t('Collapse options', 'Thu gọn lựa chọn')}</Button>
      </ScrollView>}
    </View>}
  </View>;
}
export function ColorPicker({ colors, value, loading, error, onRetry, onConfirm, onCancel }: { colors: CalendarColor[]; value?: string | null; loading?: boolean; error?: boolean; onRetry: () => void; onConfirm: (key: string) => void; onCancel: () => void }) {
  const { t } = usePreferences(), theme = useTheme();
  // Same bounded dialog/overlay insets from the first render, no one-column measure pass.
  const { width, fontScale } = useWindowDimensions(), gridWidth = Math.max(48, Math.min(480, width - 16) - 48), columns = colorColumns(gridWidth, fontScale);
  return <>
    {loading && <Text accessibilityLiveRegion="polite">{t('Loading source colors…', 'Đang tải màu của nguồn lịch…')}</Text>}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', width: '100%', minHeight: 52 }}>{colors.map(color => <View key={color.key} style={{ width: `${100 / columns}%`, padding: 2, alignItems: 'center' }}><Pressable accessibilityRole="radio" accessibilityState={{ selected: value === color.key, checked: value === color.key, disabled: Boolean(loading || error) }} disabled={Boolean(loading || error)} accessibilityLabel={`${t('Color', 'Màu')} ${color.name}`} onPress={() => onConfirm(color.key)}
      style={{ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, borderWidth: value === color.key ? 2 : 0, borderColor: theme.colors.primary }}>
      <View style={{ ...surfaceDepth(theme.dark, 'card'), height: 36, width: 36, borderRadius: 18, backgroundColor: color.color, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.colors.outline }}>{value === color.key && <View style={{ borderRadius: 10, backgroundColor: theme.colors.surface }}><AppIcon name="check" size={18} color={theme.colors.onSurface} /></View>}</View>
    </Pressable></View>)}</View>
    {!loading && !colors.length && <Text>{error ? t('Could not load source colors.', 'Chưa tải được màu của nguồn lịch.') : t('No supported colors are available for these calendars. Select compatible calendars; existing event colors are preserved.', 'Các lịch này không có màu được hỗ trợ. Chọn lịch tương thích; màu sự kiện hiện có được giữ nguyên.')}</Text>}
    {error && <Button onPress={onRetry}>{t('Retry', 'Thử lại')}</Button>}
    <Button onPress={onCancel}>{t('Cancel', 'Hủy')}</Button>
  </>;
}
