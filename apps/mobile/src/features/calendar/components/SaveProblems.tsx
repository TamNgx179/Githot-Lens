import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Switch, Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';

export type SaveRow = { key: string; calendar: string; state: 'pending' | 'sending' | 'done' | 'failed' | 'unknown' | 'skipped'; error?: string; reminderUnconfirmed?: boolean; kept?: ('color' | 'reminder')[] };

/** Shown only when at least one calendar was not saved; a full success is just a toast. */
export function SaveProblems({ title, rows, updating = false, error, children }: { title: string; rows: SaveRow[]; updating?: boolean; error?: string; children?: ReactNode }) {
  const { t } = usePreferences(), { colors } = useTheme();
  return <>
    <Text variant="titleMedium" accessibilityRole="header" style={{ fontWeight: '700' }}>{title}</Text>
    <View style={{ gap: 10 }}>
      {rows.map(row => {
        const done = row.state === 'done', uncertain = row.state === 'unknown' || row.state === 'sending';
        const label = done ? updating ? t('Updated', 'Đã cập nhật') : t('Saved', 'Đã lưu') : uncertain ? t('Not confirmed', 'Chưa xác nhận') : updating ? t('Not updated', 'Chưa cập nhật') : t('Not saved', 'Chưa lưu');
        const notes = [uncertain && !updating && t('Check that calendar. This copy will not be sent again.', 'Hãy xem lịch đó. Bản này sẽ không gửi lại.'),
          !uncertain && !done && row.error, row.reminderUnconfirmed && t('Reminder not confirmed.', 'Chưa xác nhận lời nhắc.'),
          done && row.kept?.includes('color') && t('Color left unchanged.', 'Giữ nguyên màu cũ.'), done && row.kept?.includes('reminder') && t('Reminder left unchanged.', 'Giữ nguyên lời nhắc cũ.')].filter(Boolean).join(' ');
        return <View key={row.key} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, opacity: done ? .65 : 1 }}>
          <AppIcon name={done ? 'check' : uncertain ? 'clock-outline' : 'alert-circle-outline'} size={18} color={done ? colors.onSurfaceVariant : colors.error} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text>{row.calendar}</Text>
            <Text variant="bodySmall" style={{ color: done ? colors.onSurfaceVariant : colors.error }}>{label}</Text>
            {!!notes && <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{notes}</Text>}
          </View>
        </View>;
      })}
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: colors.error }}>{error}</Text>}
    {children}
  </>;
}

/** Other calendars that hold a copy Lens created together with this event. */
export function AlsoUpdate({ calendars, missing, onlyThis, value, disabled, onChange }: { calendars: string[]; missing: number; onlyThis: boolean; value: boolean; disabled: boolean; onChange(value: boolean): void }) {
  const { t } = usePreferences(), { colors } = useTheme(), names = calendars.join(', ');
  if (!calendars.length && !missing) return null;
  if (onlyThis) return <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t('Only this calendar changes. Copies in other calendars keep this occurrence.', 'Chỉ đổi ở lịch này. Các bản ở lịch khác giữ nguyên lần này.')}</Text>;
  const label = `${t('Also update in:', 'Cập nhật luôn ở:')} ${names}`;
  return <View style={{ gap: 2 }}>
    {!!names && <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1 }}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} />
    </View>}
    {missing > 0 && <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t(`Calendars with a copy that are no longer on this device: ${missing}.`, `Lịch có bản sao nhưng không còn trên máy: ${missing}.`)}</Text>}
  </View>;
}
