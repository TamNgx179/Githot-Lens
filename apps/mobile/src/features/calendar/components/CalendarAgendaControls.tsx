import { Pressable, View } from 'react-native';
import Search from 'lucide-react-native/icons/search';
import { useTheme } from 'react-native-paper';
import { TextInput } from '../../../shared/components/DepthControls';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';

export function CalendarAgendaControls({ query, onQuery }: { query: string; onQuery(value: string): void }) {
  const theme = useTheme(), { t } = usePreferences();
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <TextInput mode="outlined" style={{ flex: 1, minWidth: 0 }} value={query} onChangeText={onQuery} maxLength={120}
        accessibilityLabel={t('Search event titles', 'Tìm theo tên sự kiện')} placeholder={t('Find in this day', 'Tìm trong ngày đang chọn')}
        autoCorrect={false} autoCapitalize="none" returnKeyType="search" left={<TextInput.Icon icon={({ color, size }) => <Search color={color} size={size} accessible={false} />} />} />
      {!!query && <Pressable accessibilityRole="button" accessibilityLabel={t('Clear search', 'Xóa tìm kiếm')} onPress={() => onQuery('')}
        style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}><AppIcon name="close" size={22} color={theme.colors.primary} /></Pressable>}
    </View>
  </View>;
}
