import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { ClayIllustration } from './ClayIllustration';
import { surfaceDepth } from './surface-depth';

export function ClayEmptyState({ kind, title, description, compact = false, framed = false, children }: {
  kind: ComponentProps<typeof ClayIllustration>['kind'];
  title: string;
  description?: string;
  compact?: boolean;
  framed?: boolean;
  children?: ReactNode;
}) {
  const { colors, dark } = useTheme();
  return <View style={{ alignItems: 'center', paddingHorizontal: 16, paddingVertical: 16, gap: compact ? 8 : 10,
    ...(framed && { ...surfaceDepth(dark, 'card'), borderRadius: 24, backgroundColor: dark ? colors.surfaceVariant : '#F3E5D8' }) }}>
    <View style={framed ? { ...surfaceDepth(dark, 'field'), backgroundColor: dark ? colors.surface : '#E9D5C1',
      borderRadius: 30, padding: 8, alignItems: 'center', justifyContent: 'center' } : undefined}>
      <ClayIllustration kind={kind} size={compact ? 76 : 108} />
    </View>
    <Text variant="titleMedium" accessibilityLiveRegion="polite"
      style={{ color: colors.primary, textAlign: 'center', maxWidth: 300 }}>{title}</Text>
    {description && <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant, textAlign: 'center', maxWidth: 280 }}>{description}</Text>}
    {children}
  </View>;
}
