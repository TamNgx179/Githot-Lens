import { useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { CalendarItem } from '../services/calendar-api';

export function CalendarOverlapNotice({ items, limited, recurring }: { items: CalendarItem[]; limited: boolean; recurring: boolean }) {
  const { t } = usePreferences(), theme = useTheme(), [visible, setVisible] = useState(3);
  if (!items.length && !limited) return null;
  return <View style={{ gap: 8, padding: 12, borderRadius: 14, backgroundColor: theme.colors.surfaceVariant }}>
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <AppIcon name={items.length ? 'clock-outline' : 'information-outline'} size={20} color={theme.colors.primary} />
      <Text accessibilityRole="header" variant="labelLarge" style={{ flex: 1 }}>{items.length
        ? t(`${items.length} overlapping events`, `${items.length} sự kiện cùng thời gian`) : t('Limited calendar check', 'Chưa đủ dữ liệu đối chiếu')}</Text>
    </View>
    {items.slice(0, visible).map(event => <View key={event.id} style={{ gap: 2 }}>
      <Text variant="bodySmall">{event.title}</Text>
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{event.date}  {event.allDay ? t('All day', 'Cả ngày') : `${event.start}–${event.end}`}{event.deviceCalendar ? `  ${event.deviceCalendar.name}` : ''}</Text>
    </View>)}
    {items.length > visible && <Button compact onPress={() => setVisible(value => value + 3)}>{t('See remaining events', 'Xem thêm sự kiện trùng')}</Button>}
    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{limited && items.length
      ? t('Partial calendar data. You can still save.', 'Dữ liệu lịch chưa đầy đủ. Bạn vẫn có thể lưu.') : recurring
      ? t('Loaded occurrences only. You can still save.', 'Chỉ đối chiếu các lần đã tải. Bạn vẫn có thể lưu.')
      : items.length ? t('Based on loaded calendars. You can still save.', 'Dựa trên lịch đã tải. Bạn vẫn có thể lưu.')
        : t('Only loaded events in this week are checked.', 'Chỉ đối chiếu sự kiện đã tải trong tuần đang xem.')}</Text>
  </View>;
}
