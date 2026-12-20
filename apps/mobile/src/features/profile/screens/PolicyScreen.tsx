import { ScrollView, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { policySections } from '../model/policy-content';

/** Bundled policy content remains readable without a connection or session. */
export function PolicyContent({ policy }: { policy: 'privacy' | 'terms' }) {
  const { t } = usePreferences(), { colors } = useTheme(), insets = useSafeAreaInsets();
  return <ScrollView testID="policy-page" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 32,
    gap: 24, width: '100%', maxWidth: 600, alignSelf: 'center' }}>
    {policySections[policy].map(section => <View key={section.title[0]} style={{ gap: 8 }}>
      <Text accessibilityRole="header" variant="titleMedium" style={{ color: colors.primary }}>{t(...section.title)}</Text>
      <Text selectable variant="bodyMedium" style={{ color: colors.onSurface, lineHeight: 24 }}>{t(...section.body)}</Text>
    </View>)}
  </ScrollView>;
}

export function PolicyScreen({ route }: { route: { params: { policy: 'privacy' | 'terms' } } }) {
  return <PolicyContent policy={route.params.policy} />;
}
