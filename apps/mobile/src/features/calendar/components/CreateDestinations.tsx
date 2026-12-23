import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Checkbox, RadioButton, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { AppIcon } from '../../../shared/components/AppIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { accountKey, calendarLabel, sameCalendar } from '../model/device-selection';
import type { DeviceCalendar } from '../services/device-calendar';

export type CreateTargets = Record<string, DeviceCalendar | null>;
export function CreateDestinations({ options, selected, disabled, onChange }: {
  options: DeviceCalendar[]; selected: CreateTargets; disabled: boolean; onChange(value: CreateTargets): void;
}) {
  const { t } = usePreferences(), theme = useTheme(), [open, setOpen] = useState(false);
  const groups = new Map<string, DeviceCalendar[]>();
  options.forEach(item => { const key = accountKey(item); groups.set(key, [...(groups.get(key) || []), item]); });
  const count = Object.keys(selected).length, chosen = Object.values(selected).filter((item): item is DeviceCalendar => Boolean(item));
  const available = ([key, item]: [string, DeviceCalendar | null]) => item ? options.some(option => sameCalendar(option, item) && option.writable) : groups.has(key);
  const unavailable = Object.entries(selected).some(entry => !available(entry));
  return <View style={{ gap: 6 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Save to calendars', 'Lưu vào lịch')} accessibilityState={{ expanded: open, disabled }} disabled={disabled} onPress={() => setOpen(!open)}
      style={{ ...surfaceDepth(theme.dark, open ? 'field' : 'control'), minHeight: 50, padding: 12, borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surface, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1 }}>{count === 1 && chosen.length === 1 ? calendarLabel(chosen[0], options) : count ? t(`${count} accounts selected`, `Đã chọn ${count} tài khoản`) : t('Choose accounts', 'Chọn tài khoản')}</Text>
      <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.onSurfaceVariant} />
    </Pressable>
    {open && <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 260, borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surface, borderRadius: 12 }} contentContainerStyle={{ padding: 8, gap: 6 }}>
      {[...groups].map(([key, items]) => {
        const writable = items.filter(item => item.writable), checked = key in selected;
        const title = (items[0].localOnly ? t('Only on this device', 'Chỉ trên máy') : items[0].accountName || items[0].name) +
          (options.some(other => other.accountName === items[0].accountName && other.accountType !== items[0].accountType) ? ` (${items[0].accountType || 'local'})` : '');
        return <View key={key}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={`${t('Create in account', 'Tạo trong tài khoản')} ${title}`} accessibilityState={{ checked, disabled: disabled || !writable.length }} disabled={disabled || !writable.length}
            onPress={() => { const next = { ...selected }; if (checked) delete next[key]; else next[key] = writable.length === 1 ? writable[0] : null; onChange(next); }}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ flex: 1, color: writable.length ? theme.colors.onSurface : theme.colors.onSurfaceVariant }}>{title}{!writable.length ? t(' · read only', ' · chỉ xem') : ''}</Text>
            <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Checkbox status={checked ? 'checked' : 'unchecked'} /></View>
          </Pressable>
          {checked && writable.length > 1 && <View style={{ paddingLeft: 16 }}>
            <Text style={{ fontSize: 12, color: theme.colors.onSurfaceVariant }}>{t('Choose one calendar for this account', 'Chọn một lịch của tài khoản này')}</Text>
            {writable.map(item => <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={calendarLabel(item, options)} accessibilityState={{ checked: Boolean(selected[key] && sameCalendar(selected[key]!, item)), disabled }} disabled={disabled}
              onPress={() => onChange({ ...selected, [key]: item })} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><RadioButton value={item.id} status={selected[key] && sameCalendar(selected[key]!, item) ? 'checked' : 'unchecked'} /></View><Text style={{ flex: 1 }}>{item.name}</Text>
            </Pressable>)}
          </View>}
        </View>;
      })}
      {!options.length && <ClayEmptyState compact kind="calendar" title={t('No connected calendars', 'Chưa có lịch liên kết')} />}
    </ScrollView>}
    {count !== chosen.length && <Text style={{ fontSize: 12, color: theme.colors.error }}>{t('Choose one calendar for every checked account.', 'Chọn một lịch cho mỗi tài khoản đã tick.')}</Text>}
    {!disabled && unavailable && <View><Text style={{ color: theme.colors.error }}>{t('A selected calendar is no longer available for writing.', 'Một lịch đã chọn không còn khả dụng để ghi.')}</Text><Button onPress={() => onChange(Object.fromEntries(Object.entries(selected).filter(available)))}>{t('Remove unavailable selections', 'Bỏ chọn lịch không còn khả dụng')}</Button></View>}
  </View>;
}
import { surfaceDepth } from '../../../shared/components/surface-depth';
