import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Text, TextInput, useTheme } from 'react-native-paper';
export function ProfileField({ label, ...props }: ComponentProps<typeof TextInput> & { label: string }) {
  const theme = useTheme();
  return <View style={{ gap: 8 }}>
    <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant, paddingLeft: 4 }}>{label}</Text>
    <TextInput {...props} mode="outlined" accessibilityLabel={label} outlineColor={theme.colors.outlineVariant}
      activeOutlineColor={theme.colors.primary} outlineStyle={{ borderRadius: 16 }}
      style={{ backgroundColor: theme.colors.elevation.level1, fontSize: 16 }} contentStyle={{ paddingVertical: 12 }} />
  </View>;
}
