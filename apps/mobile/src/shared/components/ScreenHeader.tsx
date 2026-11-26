import { createContext, useContext, type ReactNode } from 'react';

export const HeaderNotification = createContext<ReactNode>(null);
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { glossyPrimary } from './surface-depth';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function ScreenHeader({ title, leading, trailing, compactBack = false }: {
  title: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  compactBack?: boolean;
}) {
  const { colors, dark } = useTheme();
  const notification = useContext(HeaderNotification);
  const insets = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: colors.background, borderBottomWidth: 1, borderColor: colors.outlineVariant,
      paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={{ minHeight: compactBack ? 52 : 56, paddingHorizontal: compactBack ? 8 : 16, paddingVertical: compactBack ? 0 : 4, gap: 8,
        width: '100%', maxWidth: 720, alignSelf: 'center', flexDirection: 'row', alignItems: 'center' }}>
        {leading}
        <Text accessibilityRole="header" variant="headlineSmall" numberOfLines={2}
          style={{ flex: 1, fontSize: compactBack ? 24 : 22, lineHeight: compactBack ? 32 : 29, fontWeight: '700', color: dark ? colors.primary : glossyPrimary }}>{title}</Text>
        {trailing}
        {!compactBack && notification}
      </View>
    </View>
  );
}
