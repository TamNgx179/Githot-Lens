import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { GoogleCalendarIcon } from './GoogleCalendarIcon';

export function CalendarFormSection({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  const theme = useTheme();
  return <View style={{ gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: theme.colors.outlineVariant }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <AppIcon name={icon} size={18} color={theme.colors.primary} />
      <Text accessibilityRole="header" variant="titleSmall" style={{ flex: 1 }}>{title}</Text>
    </View>
    {children}
  </View>;
}

export function CalendarFormDestination({ source, title, subtitle, children }: { source: 'google' | 'device'; title: string; subtitle?: string; children?: ReactNode }) {
  const theme = useTheme();
  return <View style={{ borderRadius: 14, padding: 12, backgroundColor: theme.colors.surfaceVariant, gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {source === 'google' ? <GoogleCalendarIcon size={22} /> : <AppIcon name="calendar-month-outline" size={22} color={theme.colors.primary} />}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="labelLarge">{title}</Text>
        {!!subtitle && subtitle.trim().toLowerCase() !== title.trim().toLowerCase() && <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{subtitle}</Text>}
      </View>
    </View>
    {children}
  </View>;
}

/** Replaces the form content inside its existing Modal; never opens a stacked popup. */
export function CalendarDiscardConfirmation({ onContinue, onDiscard }: { onContinue(): void; onDiscard(): void }) {
  const theme = useTheme(), { t } = usePreferences(), { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 300;
  return <View style={{ padding: 8, gap: 16 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ padding: 10, borderRadius: 14, backgroundColor: theme.colors.surfaceVariant }}>
        <AppIcon name="pencil-outline" size={24} color={theme.colors.primary} />
      </View>
      <Text accessibilityRole="header" variant="titleMedium" style={{ flex: 1, fontWeight: '700' }}>{t('Discard changes?', 'Bỏ thay đổi?')}</Text>
    </View>
    <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('Your changes have not been saved.', 'Thay đổi của bạn chưa được lưu.')}</Text>
    <View style={{ flexDirection: compact ? 'column' : 'row', gap: 8, justifyContent: 'flex-end' }}>
      <Button textColor={theme.colors.error} contentStyle={{ minHeight: 48 }} onPress={onDiscard}>{t('Discard changes', 'Bỏ thay đổi')}</Button>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={onContinue}>{t('Keep editing', 'Tiếp tục sửa')}</Button>
    </View>
  </View>;
}
