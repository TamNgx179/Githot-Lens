import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { dateKey, monthDays, parseDate, shiftMonth, wheelIndex } from '../model/calendar-model';

export function DatePicker({ value, onConfirm, onCancel }: { value: string; onConfirm: (date: string) => void; onCancel: () => void }) {
  const { t, language } = usePreferences(), theme = useTheme(), { width, fontScale } = useWindowDimensions();
  const [selected, setSelected] = useState(value), [month, setMonth] = useState(value), [years, setYears] = useState(false);
  const yearScroll = useRef<ScrollView>(null);
  const yearHeight = Math.max(48, Math.ceil(48 * fontScale));
  const selectedYear = parseDate(month)!.getFullYear();
  const revealYear = () => yearScroll.current?.scrollTo({ y: Math.max(0, selectedYear - 2026 - 2) * yearHeight, animated: false });
  const locale = language === 'vi' ? 'vi-VN' : 'en-GB';
  const calendarWidth = Math.min(480, width - 16);
  const columns = calendarWidth >= 336 && fontScale < 1.5 ? 7 : 4;
  const cells = monthDays(month);
  const days = columns === 7 ? cells : cells.filter(Boolean);
  return <>
    <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Choose date', 'Chọn ngày')}</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Button compact accessibilityLabel={t('Previous month', 'Tháng trước')} contentStyle={{ minHeight: 48 }} onPress={() => setMonth(shiftMonth(month, -1))}><AppIcon name="chevron-left" color={theme.colors.primary} /></Button>
      <Button style={{ flex: 1 }} contentStyle={{ minHeight: 48 }} onPress={() => setYears(!years)}>{parseDate(month)!.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</Button>
      <Button compact accessibilityLabel={t('Next month', 'Tháng sau')} contentStyle={{ minHeight: 48 }} onPress={() => setMonth(shiftMonth(month, 1))}><AppIcon name="chevron-right" color={theme.colors.primary} /></Button>
    </View>
    {years ? <ScrollView ref={yearScroll} onContentSizeChange={revealYear} style={{ maxHeight: yearHeight * 5 }} nestedScrollEnabled>
      {Array.from({ length: 75 }, (_, i) => 2026 + i).map(year => <Button key={year} mode={year === selectedYear ? 'contained' : 'text'} accessibilityState={{ selected: year === selectedYear }} contentStyle={{ height: yearHeight }} onPress={() => {
        const date = parseDate(month)!, day = Math.min(parseDate(selected)!.getDate(), new Date(year, date.getMonth() + 1, 0).getDate());
        setSelected(dateKey(new Date(year, date.getMonth(), day, 12)));
        setMonth(dateKey(new Date(year, date.getMonth(), 1, 12))); setYears(false);
      }}>{year}</Button>)}
    </ScrollView> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -12 }}>
      {columns === 7 && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, index) => <Text key={label} style={{ width: `${100 / 7}%`, textAlign: 'center', paddingVertical: 8, color: theme.colors.onSurfaceVariant }}>{t(label, ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'][index])}</Text>)}
      {days.map((day, index) => day ? <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: day === selected }}
        accessibilityLabel={parseDate(day)!.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        onPress={() => setSelected(day)} style={({ pressed }) => ({ width: `${100 / columns}%`, minHeight: 48, padding: 4, opacity: pressed ? .7 : 1 })}>
        <View style={{ minHeight: 40, borderRadius: 12, justifyContent: 'center', alignItems: 'center', padding: 4,
          backgroundColor: day === selected ? theme.colors.primary : day === dateKey(new Date()) ? theme.colors.primaryContainer : theme.colors.surfaceVariant }}>
          <Text style={{ color: day === selected ? theme.colors.onPrimary : theme.colors.onSurface, fontWeight: '600' }}>{columns === 7 ? parseDate(day)!.getDate() : parseDate(day)!.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' })}</Text>
        </View>
      </Pressable> : <View key={`blank-${index}`} style={{ width: `${100 / columns}%` }} />)}
    </View>}
    {columns !== 7 && <Text style={{ fontSize: 12, color: theme.colors.onSurfaceVariant }}>{t('Days include weekday labels on compact screens.', 'Màn nhỏ hiển thị kèm thứ để dễ chọn ngày.')}</Text>}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
      <Button contentStyle={{ minHeight: 48 }} onPress={onCancel}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={() => onConfirm(selected)}>{t('Confirm', 'Xác nhận')}</Button>
    </View>
  </>;
}

function Wheel({ value, count, label, onChange }: { value: number; count: number; label: string; onChange: (value: number) => void }) {
  const theme = useTheme(), { fontScale } = useWindowDimensions(), scroll = useRef<ScrollView>(null);
  const rowHeight = Math.max(48, Math.ceil(36 * fontScale));
  const position = useRef(value); position.current = value;
  const change = (next: number) => onChange(Math.max(0, Math.min(count - 1, next)));
  const jump = (next: number) => {
    const index = Math.max(0, Math.min(count - 1, next));
    scroll.current?.scrollTo({ y: index * rowHeight, animated: false }); change(index);
  };
  // Initial positioning/font resize only. Scroll-derived changes must not trigger scrollTo.
  useEffect(() => { scroll.current?.scrollTo({ y: position.current * rowHeight, animated: false }); }, [rowHeight]);
  return <View style={{ flex: 1, gap: 4 }}>
    <Text style={{ textAlign: 'center', fontWeight: '600' }}>{label}</Text>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ min: 0, max: count - 1, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => jump(value + (event.nativeEvent.actionName === 'increment' ? 1 : -1))}
      style={{ height: rowHeight * 3, borderRadius: 16, overflow: 'hidden', backgroundColor: theme.colors.surfaceVariant }}>
      <View pointerEvents="none" style={{ position: 'absolute', top: rowHeight, height: rowHeight, left: 0, right: 0, backgroundColor: theme.colors.primaryContainer }} />
      <ScrollView ref={scroll} nestedScrollEnabled showsVerticalScrollIndicator={false} snapToInterval={rowHeight} decelerationRate="fast"
        contentContainerStyle={{ paddingVertical: rowHeight }}
        scrollEventThrottle={16} onScroll={event => change(wheelIndex(event.nativeEvent.contentOffset.y, rowHeight, count))}
        onMomentumScrollEnd={event => change(wheelIndex(event.nativeEvent.contentOffset.y, rowHeight, count))}
        onScrollEndDrag={event => { if (!event.nativeEvent.velocity?.y) change(wheelIndex(event.nativeEvent.contentOffset.y, rowHeight, count)); }}>
        {Array.from({ length: count }, (_, number) => <Pressable key={number} accessible={false} onPress={() => jump(number)}
          style={{ height: rowHeight, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ fontSize: 24, fontWeight: number === value ? '700' : '400', color: number === value ? theme.colors.primary : theme.colors.onSurfaceVariant }}>{String(number).padStart(2, '0')}</Text>
        </Pressable>)}
      </ScrollView>
    </View>
  </View>;
}
export function TimePicker({ value, label, onConfirm, onCancel }: { value: string; label: string; onConfirm: (time: string) => void; onCancel: () => void }) {
  const { t } = usePreferences(), [hour, setHour] = useState(Number(value.slice(0, 2))), [minute, setMinute] = useState(Number(value.slice(3)));
  return <>
    <Text variant="titleLarge" style={{ fontWeight: '700' }}>{label}</Text>
    <View style={{ flexDirection: 'row', gap: 16 }}>
      <Wheel label={t('Hour', 'Giờ')} count={24} value={hour} onChange={setHour} />
      <Wheel label={t('Minute', 'Phút')} count={60} value={minute} onChange={setMinute} />
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
      <Button contentStyle={{ minHeight: 48 }} onPress={onCancel}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={() => onConfirm(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`)}>{t('Confirm', 'Xác nhận')}</Button>
    </View>
  </>;
}
