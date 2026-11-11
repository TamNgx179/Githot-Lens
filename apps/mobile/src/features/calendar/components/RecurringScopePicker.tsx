import { surfaceDepth } from '../../../shared/components/surface-depth';
import { Pressable, View } from 'react-native';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';

export function RecurringScopePicker({ deleting, title, when, source, repeat, loading, error, onClose, onChoose }: {
  deleting: boolean; title: string; when: string; source: string; repeat?: string; loading: boolean; error: boolean;
  onClose(): void; onChoose(scope: 'instance' | 'series'): void;
}) {
  const theme = useTheme(), { t } = usePreferences();
  const options = [
    { scope: 'instance' as const, icon: 'calendar-month-outline' as const, label: t('Only this event', 'Chỉ sự kiện này'), hint: t('Other occurrences stay unchanged.', 'Các lần lặp khác vẫn giữ nguyên.') },
    { scope: 'series' as const, icon: 'repeat' as const, label: t('Entire series', 'Toàn bộ chuỗi lặp'), hint: deleting ? t('Delete every occurrence in this series.', 'Xóa tất cả các lần thuộc chuỗi này.') : t('Apply changes to every occurrence.', 'Áp dụng thay đổi cho toàn bộ chuỗi.') },
  ];
  return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="header" variant="titleLarge" style={{ flex: 1, fontWeight: '700' }}>{deleting ? t('Delete repeating event', 'Xóa lịch lặp') : t('Edit repeating event', 'Sửa lịch lặp')}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Close', 'Đóng')} accessibilityState={{ disabled: loading }} disabled={loading} onPress={onClose} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="close" size={22} color={theme.colors.onSurfaceVariant} /></Pressable>
    </View>
    <View style={{ ...surfaceDepth(theme.dark, 'card'), padding: 12, gap: 5, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
      <Text style={{ fontSize: 12, color: theme.colors.onSurfaceVariant }}>{t('Event', 'Sự kiện')}</Text>
      <Text style={{ fontSize: 17, lineHeight: 24, fontWeight: '700' }}>{title || t('Untitled event', 'Sự kiện chưa đặt tên')}</Text>
      <Text style={{ fontSize: 13, lineHeight: 20 }}>{when}</Text>
      {source && <Text style={{ fontSize: 12, lineHeight: 18, color: theme.colors.onSurfaceVariant }}>{source}</Text>}
      {repeat && <Text style={{ fontSize: 12, lineHeight: 18, color: theme.colors.onSurfaceVariant }}>{repeat}</Text>}
    </View>
    <Text style={{ fontWeight: '600' }}>{t('Choose which events', 'Chọn phạm vi áp dụng')}</Text>
    {options.map(option => <Pressable key={option.scope} accessibilityRole="button" accessibilityLabel={option.label} accessibilityHint={option.hint} accessibilityState={{ disabled: loading }} disabled={loading} onPress={() => onChoose(option.scope)}
      style={({ pressed }) => ({ padding: 12, minHeight: 72, borderRadius: 12, borderWidth: 1, borderColor: deleting && option.scope === 'series' ? theme.colors.error : theme.colors.outlineVariant, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: loading ? .5 : pressed ? .7 : 1 })}>
      <AppIcon name={option.icon} size={22} color={deleting && option.scope === 'series' ? theme.colors.error : theme.colors.primary} />
      <View style={{ flex: 1, gap: 3 }}><Text style={{ fontSize: 14, lineHeight: 21, fontWeight: '700', color: deleting && option.scope === 'series' ? theme.colors.error : theme.colors.onSurface }}>{option.label}</Text><Text style={{ fontSize: 12, lineHeight: 18, color: theme.colors.onSurfaceVariant }}>{option.hint}</Text></View>
      <AppIcon name="chevron-right" size={18} color={theme.colors.onSurfaceVariant} />
    </Pressable>)}
    {deleting && <Text style={{ fontSize: 12, lineHeight: 18, color: theme.colors.onSurfaceVariant }}>{t('You will review and confirm deletion next.', 'Bạn sẽ xác nhận xóa ở bước tiếp theo.')}</Text>}
    {loading && <ActivityIndicator accessibilityLabel={t('Loading series', 'Đang đọc chuỗi lịch')} />}
    {error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{t('This series cannot be edited safely here. Refresh or use its calendar app.', 'Chưa thể sửa chuỗi này an toàn ở đây. Làm mới hoặc dùng ứng dụng lịch của nguồn.')}</Text>}
  </View>;
}
