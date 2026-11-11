import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { TextInput } from '../../../shared/components/DepthControls';
import { useResponsiveLayout } from '../../../shared/layout/useResponsiveLayout';
export function ProfileField({ label, ...props }: ComponentProps<typeof TextInput> & { label: string }) {
  const theme = useTheme();
  const layout = useResponsiveLayout();
  return <View style={{ gap: layout.compact ? 4 : 8 }}>
    <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant, paddingLeft: 4 }}>{label}</Text>
    <TextInput {...props} mode="outlined" accessibilityLabel={label} outlineColor={theme.colors.outlineVariant}
      dense activeOutlineColor={theme.colors.primary} outlineStyle={{ borderRadius: 12 }}
      style={{ backgroundColor: theme.colors.elevation.level1, fontSize: layout.compact ? 14 : 15, minHeight: 48 }} contentStyle={{ paddingVertical: 4 }} />
  </View>;
}
