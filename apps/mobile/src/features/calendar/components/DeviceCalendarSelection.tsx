import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Checkbox, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DeviceCalendar } from '../services/device-calendar';
import { accountKey, calendarLabel, sameCalendar } from '../model/device-selection';
import { nativeVisible } from '../model/device-selection';
import { AppIcon } from '../../../shared/components/AppIcon';

export function DeviceCalendarSelection({ options, selected, destination, busy, initialViewMode = 'filtered', onSave }: {
  options: DeviceCalendar[]; selected: DeviceCalendar[]; destination: string | null; busy: boolean;
  initialViewMode?: 'all' | 'filtered'; onSave(items: DeviceCalendar[], destinationId: string | null, mode?: 'all' | 'filtered'): Promise<void>;
}) {
  const { t } = usePreferences(), theme = useTheme();
  const [checked, setChecked] = useState(selected), [target, setTarget] = useState(destination);
  const [allDevice, setAllDevice] = useState(initialViewMode === 'all');
  useEffect(() => { if (allDevice) setChecked(options.filter(nativeVisible)); }, [allDevice, options]);
  const displayed = allDevice ? options.filter(nativeVisible) : checked;
  const [accountsOpen, setAccountsOpen] = useState(false);
  const groups = new Map<string, DeviceCalendar[]>();
  options.forEach(item => { const key = accountKey(item); groups.set(key, [...(groups.get(key) || []), item]); });
  const toggle = (item: DeviceCalendar) => {
    setAllDevice(false);
    const exists = checked.some(value => sameCalendar(value, item));
    setChecked(previous => exists ? previous.filter(value => !sameCalendar(value, item)) : [...previous.filter(value => value.id !== item.id), item]);
    if (target === item.id && (exists || checked.some(value => value.id === item.id && !sameCalendar(value, item)))) setTarget(null);
  };
  const toggleAccount = (items: DeviceCalendar[]) => {
    setAllDevice(false);
    const all = items.every(item => checked.some(value => sameCalendar(value, item)));
    setChecked(previous => [...previous.filter(value => !items.some(item => item.id === value.id)), ...(all ? [] : items)]);
    if (items.some(item => item.id === target) && (all || items.some(item => item.id === target && checked.some(value => value.id === item.id && !sameCalendar(value, item))))) setTarget(null);
  };
  const accountCount = new Set(checked.map(accountKey)).size;
  const dropdownStyle = { ...surfaceDepth(theme.dark, accountsOpen ? 'field' : 'control'), minHeight: 50, padding: 12, borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant, borderRadius: 16, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 };
  return <View style={{ gap: 8 }}>
    <Text style={{ fontWeight: '700' }}>{t('Accounts to show', 'Tài khoản hiển thị')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Accounts to show', 'Tài khoản hiển thị')} accessibilityState={{ expanded: accountsOpen, disabled: busy }} disabled={busy} onPress={() => setAccountsOpen(!accountsOpen)} style={dropdownStyle}>
      <Text style={{ flex: 1 }}>{checked.length ? t(`${accountCount} accounts · ${checked.length} calendars`, `${accountCount} tài khoản · ${checked.length} lịch`) : t('Choose accounts', 'Chọn tài khoản')}</Text>
      <AppIcon name={accountsOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.onSurfaceVariant} />
    </Pressable>
    {accountsOpen && <View style={{ borderWidth: 1, borderColor: theme.colors.outlineVariant, borderRadius: 12, overflow: 'hidden' }}><ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 280 }} contentContainerStyle={{ padding: 8, gap: 8 }}>
    {[...groups].map(([key, items]) => {
      const count = items.filter(item => checked.some(value => sameCalendar(value, item))).length;
      const title = (items[0].localOnly ? t('Only on this device', 'Chỉ trên máy') : items[0].accountName || t('Other calendars', 'Lịch khác')) + (!items[0].localOnly && options.some(other => other.accountName === items[0].accountName && other.accountType !== items[0].accountType) ? ` (${items[0].accountType})` : '');
      return <View key={key} style={{ gap: 4 }}>
      <Pressable accessibilityRole="checkbox" accessibilityLabel={`${t('Select account', 'Chọn tài khoản')} ${title}`} accessibilityState={{ checked: count === items.length ? true : count ? 'mixed' : false, disabled: busy }} disabled={busy} onPress={() => toggleAccount(items)} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants"><Checkbox status={count === items.length ? 'checked' : count ? 'indeterminate' : 'unchecked'} /></View>
        <Text style={{ flex: 1, color: theme.colors.primary, fontWeight: '700' }}>{title}</Text>
      </Pressable>
      {items.map(item => {
        const selected = checked.some(value => sameCalendar(value, item));
        return <Pressable key={item.id} accessibilityRole="checkbox" accessibilityLabel={calendarLabel(item, options)} accessibilityState={{ checked: selected, disabled: busy }} disabled={busy} onPress={() => toggle(item)}
          style={{ minHeight: 48, paddingLeft: 20, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants"><Checkbox status={selected ? 'checked' : 'unchecked'} /></View>
          <Text style={{ flex: 1 }}>{options.some(other => other.id !== item.id && other.name === item.name && accountKey(other) === accountKey(item)) ? `${item.name} · #${item.id}` : item.name}{!item.writable ? t(' · read only', ' · chỉ xem') : ''}</Text>
        </Pressable>;
      })}
    </View>; })}
    {!options.length && !busy && <ClayEmptyState compact kind="calendar" title={t('No calendars available', 'Chưa có lịch khả dụng')} />}
    </ScrollView></View>}
    {!busy && checked.some(item => !options.some(option => sameCalendar(option, item))) && <Text style={{ color: theme.colors.error }}>{t('A selected calendar is unavailable. Remove it or reopen this list before saving.', 'Một lịch đã chọn không còn khả dụng. Bỏ lịch đó hoặc mở lại danh sách trước khi lưu.')}</Text>}
    {!busy && checked.filter(item => !options.some(option => sameCalendar(option, item))).map(item => <Button key={item.id} onPress={() => toggle(item)}>{t('Remove unavailable calendar:', 'Bỏ lịch không còn khả dụng:')} {calendarLabel(item)}</Button>)}
    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
      <Button mode="contained" loading={busy} disabled={busy || !displayed.length || !allDevice && checked.some(item => !options.some(option => sameCalendar(option, item)))} onPress={() => { if (allDevice) void onSave(displayed, displayed.some(item => item.id === target && item.writable) ? target || null : null, 'all'); else void onSave(checked, target || null); }}>{t('Save calendars', 'Lưu lựa chọn')}</Button>
    </View>
  </View>;
}
import { surfaceDepth } from '../../../shared/components/surface-depth';
