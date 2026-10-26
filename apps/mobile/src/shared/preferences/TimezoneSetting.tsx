import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button, RadioButton, Text, TextInput } from 'react-native-paper';
import { KeyboardSafeDialog } from '../components/KeyboardSafeDialog';
import { useFeedback } from '../feedback/FeedbackProvider';
import { usePreferences } from './PreferencesProvider';
import { availableTimezones, canonicalTimezone, supportedTimezones } from './timezone';

export function TimezoneSetting() {
  const { t, timezone, effectiveTimezone, timezoneReady, preferenceError, setTimezone } = usePreferences(), feedback = useFeedback();
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [selection, select] = useState(timezone), [busy, setBusy] = useState(false);
  const [zones, setZones] = useState<string[]>([]);
  const search = query.toLowerCase().replace(/_/g, ' ');
  const filtered = zones.filter(zone => `${zone.replace(/_/g, ' ')} ${['Asia/Saigon', 'Asia/Ho_Chi_Minh'].includes(zone) ? 'Vietnam Việt Nam Ho Chi Minh' : ''}`.toLowerCase().includes(search));
  const typed = canonicalTimezone(query);
  if (typed && !filtered.includes(typed)) filtered.unshift(typed);
  const close = () => { if (!busy) setOpen(false); };
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Time zone', 'Múi giờ')} disabled={!timezoneReady}
      onPress={() => { select(timezone); setQuery(''); setZones(supportedTimezones()); setOpen(true); void availableTimezones().then(setZones); }} style={{ minHeight: 56, paddingVertical: 8 }}>
      <Text variant="titleSmall">{t('Time zone', 'Múi giờ')}</Text>
      <Text>{timezone === 'system' ? `${t('Follow device', 'Theo thiết bị')} · ${effectiveTimezone || t('Unavailable', 'Không khả dụng')}` : timezone}</Text>
    </Pressable>
    {preferenceError && <Text accessibilityRole="alert">{t('Check your settings: a preference could not be loaded or saved.', 'Kiểm tra cài đặt: chưa đọc hoặc lưu được tùy chọn.')}</Text>}
    <KeyboardSafeDialog visible={open} busy={busy} onClose={close} actions={<>
      <Button disabled={busy} onPress={close}>{t('Cancel', 'Hủy')}</Button>
      <Button mode="contained" loading={busy} disabled={busy} onPress={() => { setBusy(true); void setTimezone(selection).then(() => {
        setOpen(false); feedback.show(t('Time zone saved', 'Đã lưu múi giờ'), 'success');
      }).catch(() => feedback.show(t('Could not save time zone. Try again.', 'Chưa lưu được múi giờ. Hãy thử lại.'), 'error')).finally(() => setBusy(false)); }}>{t('Save', 'Lưu')}</Button>
    </>}>
      <Text variant="titleLarge">{t('Time zone', 'Múi giờ')}</Text>
      <Text>{t('Used to create and display events. Existing event times are not changed.', 'Dùng khi tạo và hiển thị lịch. Không thay đổi thời điểm sự kiện đã lưu.')}</Text>
      <RadioButton.Item label={t('Follow device', 'Theo thiết bị')} value="system" status={selection === 'system' ? 'checked' : 'unchecked'} disabled={busy} onPress={() => select('system')} />
      <TextInput accessibilityLabel={t('Search region or city', 'Tìm vùng hoặc thành phố')} label={t('Search region or city', 'Tìm vùng hoặc thành phố')} value={query} onChangeText={setQuery} autoCapitalize="none" />
      <ScrollView style={{ maxHeight: 280 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {!filtered.length && <Text>{t('No time zones found', 'Không tìm thấy múi giờ')}</Text>}
        {filtered.slice(0, 40).map(item => <RadioButton.Item key={item} label={item} value={item} status={selection === item ? 'checked' : 'unchecked'} disabled={busy} onPress={() => select(item)} />)}
        {filtered.length > 40 && <Text>{t('Search to narrow the list', 'Tìm kiếm để thu gọn danh sách')}</Text>}
      </ScrollView>
    </KeyboardSafeDialog>
  </View>;
}
