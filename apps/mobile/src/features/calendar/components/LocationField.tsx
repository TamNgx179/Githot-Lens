import type { Ref } from 'react';
import { View, type TextInput as NativeTextInput } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { TextInput } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { LOCATION_LIMIT } from '../model/draft-review';

/** Longer locations created elsewhere stay intact, so the input limit never cuts existing text. */
export function LocationField({ ref, value, originalLength = 0, disabled, error, unsupported, onChange }: { ref?: Ref<NativeTextInput>; value: string; originalLength?: number; disabled?: boolean; error?: boolean; unsupported?: boolean; onChange(value: string): void }) {
  const { t } = usePreferences(), theme = useTheme(), label = t('Location or room', 'Địa điểm hoặc phòng');
  return <View style={{ gap: 4 }}><Text>{label}</Text>
    <TextInput ref={ref} mode="outlined" dense value={value} editable={!disabled} accessibilityLabel={label} autoCapitalize="sentences" returnKeyType="done"
      maxLength={Math.max(LOCATION_LIMIT, originalLength)} error={error} onChangeText={onChange}
      placeholder={t('For example: Room A3', 'Ví dụ: Phòng A3')} style={{ backgroundColor: theme.colors.surfaceVariant }} />
    {error && <Text style={{ color: theme.colors.error }}>{t('Use up to 200 characters.', 'Nhập tối đa 200 ký tự.')}</Text>}
    {unsupported && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
      {t('Saving a location to Google Calendar is not available yet. The event will be saved without this change.', 'Chưa lưu được địa điểm vào Google Calendar. Sự kiện sẽ được lưu mà không có thay đổi này.')}</Text>}
  </View>;
}
