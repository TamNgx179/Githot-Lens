import { useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Icon, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ClayIllustration } from '../../../shared/components/ClayIllustration';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { helpTopics } from '../content';
export function HelpScreen() {
  const { t } = usePreferences(), { colors, dark } = useTheme(), insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState<string | null>(null);
  return <ScrollView testID="help-screen" contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24,
    gap: 12, maxWidth: 600, width: '100%', alignSelf: 'center' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 24, backgroundColor: colors.secondaryContainer }}>
      <View style={{ flex: 1, gap: 6 }}><Text accessibilityRole="header" variant="titleMedium" style={{ color: colors.onSecondaryContainer }}>{t('A little guidance', 'Dùng Lens dễ hơn')}</Text>
        <Text variant="bodyMedium" style={{ color: colors.onSecondaryContainer }}>{t('Choose a topic. Available offline.', 'Chọn điều bạn cần. Luôn có sẵn khi mất mạng.')}</Text></View>
      {width >= 360 && fontScale < 1.5 && <ClayIllustration kind="assistant" size={72} />}
    </View>
    {helpTopics.map(topic => {
      const open = expanded === topic.id, title = t(...topic.title);
      return <View key={topic.id} style={{ borderRadius: 22, backgroundColor: colors.surface, ...surfaceDepth(dark, 'card') }}>
        <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={() => setExpanded(open ? null : topic.id)}
          accessibilityHint={open ? t('Hide the steps for this topic', 'Ẩn các bước của chủ đề này') : t('Show the steps for this topic', 'Hiện các bước của chủ đề này')}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 64, opacity: pressed ? .65 : 1 })}>
          <View importantForAccessibility="no-hide-descendants"><Icon source={topic.icon} size={23} color={colors.primary} /></View><Text variant="titleSmall" style={{ flex: 1 }}>{title}</Text>
          <View importantForAccessibility="no-hide-descendants"><Icon source={open ? 'chevron-up' : 'chevron-down'} size={22} color={colors.onSurfaceVariant} /></View>
        </Pressable>
        {open && <View style={{ paddingHorizontal: 16, paddingBottom: 18, gap: 16 }}>{topic.steps.map((step, index) => <View key={index} accessible accessibilityLabel={`${index + 1}. ${t(...step)}`}>
          <Text variant="bodyMedium" style={{ color: colors.onSurface }}><Text style={{ color: colors.primary }}>{index + 1}. </Text>{t(...step)}</Text></View>)}</View>}
      </View>;
    })}
  </ScrollView>;
}
