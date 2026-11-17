import { surfaceDepth } from '../components/surface-depth';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, IconButton, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../components/DepthControls';
import { AppIcon } from '../components/AppIcon';
import { KeyboardSafeDialog } from '../components/KeyboardSafeDialog';
import { useFeedback } from '../feedback/FeedbackProvider';
import { usePreferences } from './PreferencesProvider';
import { availableTimezones, canonicalTimezone, supportedTimezones } from './timezone';
import { timezoneLabel, timezoneMatches, timezoneOffset } from './timezone-labels';

export function TimezoneSetting() {
  const { t, language, timezone, effectiveTimezone, timezoneReady, preferenceError, setTimezone } = usePreferences(), feedback = useFeedback(), theme = useTheme();
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [selection, select] = useState(timezone), [busy, setBusy] = useState(false);
  const [zones, setZones] = useState<string[]>([]);
  const [loading, setLoading] = useState(false), [catalogError, setCatalogError] = useState(false), [saveError, setSaveError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [dropdownOpen, setDropdownOpen] = useState(false), [manualZone, setManualZone] = useState(timezone === 'system' ? effectiveTimezone || 'UTC' : timezone);
  const [visibleCount, setVisibleCount] = useState(40);
  const offsetCache = useRef(new Map<string, string>());
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  const secondary = theme.colors.onSurfaceVariant;
  const filtered = [...new Set([...(selection !== 'system' ? [selection] : []), ...zones])].filter(zone => timezoneMatches(zone, query, language));
  const typed = canonicalTimezone(query.trim());
  if (typed && !filtered.includes(typed)) filtered.unshift(typed);
  const close = () => { if (!busy) { generation.current++; setOpen(false); } };
  const loadCatalog = () => {
    const request = ++generation.current;
    setLoading(true); setCatalogError(false);
    void availableTimezones().then(items => {
      if (request === generation.current) setZones(items);
    }).catch(() => { if (request === generation.current) setCatalogError(true); })
      .finally(() => { if (request === generation.current) setLoading(false); });
  };
  const openPicker = () => { select(timezone); setManualZone(timezone === 'system' ? effectiveTimezone || 'UTC' : timezone); setDropdownOpen(false); setVisibleCount(40); offsetCache.current.clear(); setQuery(''); setSaveError(false); setNow(Date.now()); setZones(supportedTimezones()); setOpen(true); loadCatalog(); };
  const chosenZone = selection === 'system' ? effectiveTimezone : selection;
  const choose = (value: string) => { select(value); setSaveError(false); };
  const option = (zone: string) => {
    const checked = selection === zone;
    if (!offsetCache.current.has(zone)) offsetCache.current.set(zone, timezoneOffset(zone, now));
    return <Pressable key={zone} accessibilityRole="radio" accessibilityLabel={zone} accessibilityState={{ checked, disabled: busy }} disabled={busy} onPress={() => { choose(zone); setManualZone(zone); setDropdownOpen(false); }}
      style={[styles.option, { backgroundColor: checked ? theme.colors.primaryContainer : theme.colors.surface, borderColor: checked ? theme.colors.primary : theme.colors.outlineVariant }]}>
      <View style={styles.grow}><Text variant="titleSmall" style={{ color: checked ? theme.colors.onPrimaryContainer : theme.colors.onSurface }}>{timezoneLabel(zone, language)}</Text>
        <Text variant="bodySmall" style={{ color: secondary }}>{zone}</Text></View>
      <View style={styles.trailing}><Text variant="labelMedium" style={{ color: secondary }}>{offsetCache.current.get(zone)}</Text>
        {checked && <AppIcon name="check" size={20} color={theme.colors.primary} />}</View>
    </Pressable>;
  };
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Time zone', 'Múi giờ')} accessibilityState={{ expanded: open, disabled: !timezoneReady }} disabled={!timezoneReady}
      onPress={openPicker} style={({ pressed }) => [styles.row, { opacity: pressed ? .65 : 1 }]}>
      <AppIcon name="globe" size={20} color={theme.colors.primary} />
      <View style={styles.grow}><Text variant="titleSmall">{t('Time zone', 'Múi giờ')}</Text>
        <Text variant="bodySmall" style={{ color: secondary }}>{timezone === 'system' ? t('Follow device', 'Theo thiết bị') + ' · ' : ''}{effectiveTimezone ? timezoneLabel(effectiveTimezone, language) : t('Unavailable', 'Không khả dụng')}</Text></View>
      <AppIcon name="chevron-right" size={20} color={secondary} />
    </Pressable>
    {preferenceError && <Text accessibilityRole="alert">{t('Check your settings: a preference could not be loaded or saved.', 'Kiểm tra cài đặt: chưa đọc hoặc lưu được tùy chọn.')}</Text>}
    <KeyboardSafeDialog visible={open} busy={busy} onClose={close} actions={<>
      <Button disabled={busy} onPress={close}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" loading={busy} disabled={busy} onPress={() => { setBusy(true); void setTimezone(selection).then(() => {
        generation.current++; setOpen(false); feedback.show(t('Time zone saved', 'Đã lưu múi giờ'), 'success');
      }).catch(() => { setSaveError(true); feedback.show(t('Could not save time zone. Try again.', 'Chưa lưu được múi giờ. Hãy thử lại.'), 'error'); }).finally(() => setBusy(false)); }}>{t('Save', 'Lưu')}</Button>
    </>}>
      <View style={styles.header}><Text variant="titleLarge" style={styles.grow}>{t('Time zone', 'Múi giờ')}</Text>
        <IconButton icon="close" accessibilityLabel={t('Close time zone', 'Đóng múi giờ')} disabled={busy} onPress={close} style={{ margin: 0, width: 48, height: 48 }} /></View>
      <View style={[styles.summary, { ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surfaceVariant }]}>
        <AppIcon name="globe" size={24} color={theme.colors.primary} /><View style={styles.grow}>
          <Text variant="titleMedium">{chosenZone ? timezoneLabel(chosenZone, language) : t('Unavailable', 'Không khả dụng')}</Text>
          <Text variant="bodySmall" style={{ color: secondary }}>{chosenZone || '—'}</Text>
          <Text variant="bodySmall" style={{ color: secondary }}>{t('Current offset', 'Độ lệch hiện tại')}{chosenZone ? ` · ${timezoneOffset(chosenZone, now)}` : ''}</Text>
        </View></View>
      <Pressable accessibilityRole="radio" accessibilityLabel={t('Follow device', 'Theo thiết bị')} accessibilityState={{ checked: selection === 'system', disabled: busy }} disabled={busy} onPress={() => { choose('system'); setDropdownOpen(false); }}
        style={[styles.option, { borderColor: selection === 'system' ? theme.colors.primary : theme.colors.outlineVariant, backgroundColor: selection === 'system' ? theme.colors.primaryContainer : theme.colors.surface }]}>
        <View style={styles.grow}><Text variant="titleSmall">{t('Follow device', 'Theo thiết bị')}</Text>
          <Text variant="bodySmall" style={{ color: secondary }}>{t('Updates when your device time zone changes', 'Tự đổi theo múi giờ của thiết bị')}</Text></View>
        <View style={[styles.radio, { borderColor: selection === 'system' ? theme.colors.primary : theme.colors.outline }]}>{selection === 'system' && <View style={[styles.radioDot, { backgroundColor: theme.colors.primary }]} />}</View>
      </Pressable>
      <View style={[styles.manualCard, { ...surfaceDepth(theme.dark, 'card'), borderColor: selection !== 'system' ? theme.colors.primary : theme.colors.outlineVariant, backgroundColor: theme.colors.surface }]}>
      <Pressable accessibilityRole="radio" accessibilityLabel={t('Choose manually', 'Tự chọn múi giờ')} accessibilityState={{ checked: selection !== 'system', disabled: busy }} disabled={busy} onPress={() => choose(manualZone)}
        style={[styles.option, { borderWidth: 0, borderRadius: 0, backgroundColor: selection !== 'system' ? theme.colors.primaryContainer : theme.colors.surface }]}>
        <View style={styles.grow}><Text variant="titleSmall">{t('Choose manually', 'Tự chọn múi giờ')}</Text><Text variant="bodySmall" style={{ color: secondary }}>{t('Use one time zone in Lens', 'Dùng một múi giờ riêng cho Lens')}</Text></View>
        <View style={[styles.radio, { borderColor: selection !== 'system' ? theme.colors.primary : theme.colors.outline }]}>{selection !== 'system' && <View style={[styles.radioDot, { backgroundColor: theme.colors.primary }]} />}</View>
      </Pressable>
      {selection !== 'system' && <View style={styles.manualBody}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Select time zone', 'Chọn múi giờ')} accessibilityState={{ expanded: dropdownOpen, disabled: busy }} disabled={busy} onPress={() => setDropdownOpen(value => !value)}
        style={[styles.option, surfaceDepth(theme.dark, dropdownOpen ? 'field' : 'control'), { borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant }]}>
        <View style={styles.grow}><Text variant="titleSmall">{timezoneLabel(selection, language)}</Text><Text variant="bodySmall" style={{ color: secondary }}>{selection}</Text></View>
        <AppIcon name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.primary} />
      </Pressable>
      {dropdownOpen && <>
      <TextInput mode="outlined" dense accessibilityLabel={t('Search region or city', 'Tìm vùng hoặc thành phố')} label={t('Search region or city', 'Tìm vùng hoặc thành phố')} value={query} onChangeText={value => { setQuery(value); setVisibleCount(40); }} autoCapitalize="none" autoCorrect={false} editable={!busy} />
      {loading && <ActivityIndicator size="small" accessibilityLabel={t('Loading time zones', 'Đang tải múi giờ')} />}
      {catalogError && <View><Text>{t('Some regions could not be loaded. Search by IANA name or retry.', 'Chưa tải đủ danh sách. Tìm bằng tên IANA hoặc thử lại.')}</Text><Button disabled={busy} onPress={loadCatalog}>{t('Retry list', 'Tải lại danh sách')}</Button></View>}
      <ScrollView accessibilityLabel={t('Available time zones', 'Danh sách múi giờ')} style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 8 }} nestedScrollEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" scrollEventThrottle={100}
        onScroll={({ nativeEvent }) => { if (nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height >= nativeEvent.contentSize.height - 80) setVisibleCount(count => Math.min(count + 40, filtered.length)); }}>
        {!filtered.length && <Text style={{ paddingVertical: 20, color: secondary, textAlign: 'center' }}>{t('No time zones found', 'Không tìm thấy múi giờ')}</Text>}
        {filtered.slice(0, visibleCount).map(option)}
      </ScrollView>
      </>}
      </View>}
      </View>
      <Text variant="bodySmall" style={{ color: secondary }}>{t('Used to create and display events. Existing event times are not changed.', 'Dùng khi tạo và hiển thị lịch. Không thay đổi thời điểm sự kiện đã lưu.')}</Text>
      {saveError && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{t('Could not save time zone. Try again.', 'Chưa lưu được múi giờ. Hãy thử lại.')}</Text>}
    </KeyboardSafeDialog>
  </View>;
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingVertical: 10 },
  grow: { flex: 1, flexShrink: 1, minWidth: 0, gap: 3 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16 },
  option: { flexDirection: 'row', alignItems: 'center', minHeight: 64, gap: 10, padding: 12, borderWidth: 1, borderRadius: 12 },
  trailing: { alignItems: 'flex-end', gap: 4, flexShrink: 0 },
  radio: { width: 22, height: 22, borderWidth: 2, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  manualCard: { borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  manualBody: { padding: 12, gap: 12 },
});
