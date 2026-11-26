import type { ReactNode } from 'react';
import { View } from 'react-native';
import { IconButton, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader } from './ScreenHeader';
import { glossyPrimary } from './surface-depth';

/** Top-level stack headers own the top inset; modal callers already own theirs. */
export function BackHeader({ title, label, onBack, trailing, safeTop = true }: {
  title: string; label: string; onBack: () => void; trailing?: ReactNode; safeTop?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { colors, dark } = useTheme();
  return <View style={{ paddingTop: safeTop ? insets.top : 0, backgroundColor: colors.background }}>
    <ScreenHeader title={title}
      leading={<IconButton icon="arrow-left" size={26} iconColor={dark ? colors.primary : glossyPrimary} accessibilityLabel={label}
        onPress={onBack} style={{ margin: 0, width: 48, height: 48 }} />}
      trailing={trailing} compactBack />
  </View>;
}
