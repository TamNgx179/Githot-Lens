import { Image, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';

const folder = require('../../../../assets/documents/clay-folder.png');

export function DocumentsEmpty() {
  const { t } = usePreferences();
  const { colors } = useTheme();
  return <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
    <Image source={folder} accessible={false} resizeMode="contain" style={{ width: 104, height: 96 }} />
    <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant, textAlign: 'center' }}>
      {t('No files yet.', 'Chưa có tệp nào.')}
    </Text>
  </View>;
}
