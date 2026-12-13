import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { CalendarOperation } from '../services/calendar-api';
import type { CreateChild } from '../model/device-create-batch';
import { operationRecovery } from '../model/calendar-recovery';

export function CalendarRecoveryNotice({ operation, busy, detail, onCheck, onReconnect }: {
  operation: Pick<CalendarOperation, 'state' | 'error' | 'retryAt'>; busy: boolean; detail?: string;
  onCheck?(): unknown | Promise<unknown>; onReconnect?(): void;
}) {
  const theme = useTheme(), { t, language } = usePreferences();
  const recovery = operationRecovery(operation);
  const [checking, setChecking] = useState(false), [expanded, setExpanded] = useState(false), [now, setNow] = useState(Date.now);
  const [checkFailed, setCheckFailed] = useState(false);
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    setNow(Date.now());
    if (!recovery.retryAt || recovery.retryAt <= Date.now()) return;
    const timer = setInterval(() => { const time = Date.now(); setNow(time); if (time >= recovery.retryAt!) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [recovery.retryAt]);
  if (recovery.state === 'done') return null;
  const working = busy || checking;
  const waiting = recovery.action === 'check' && recovery.retryAt !== null && recovery.retryAt > now;
  const title = recovery.state === 'failed' ? t('Change stopped', 'Thay đổi đã dừng') : recovery.state === 'cancelled' ? t('Change cancelled', 'Thay đổi đã hủy') :
    recovery.state === 'permission' ? t('Calendar access required', 'Cần cấp lại quyền lịch') : recovery.state === 'paused' ? t('Change paused', 'Thay đổi đang tạm dừng') : t('Awaiting confirmation', 'Đang chờ xác nhận');
  const description = recovery.state === 'failed' || recovery.state === 'cancelled' ? t('Review the source calendar before making another change.', 'Kiểm tra lịch nguồn trước khi thao tác lại.') :
    recovery.state === 'permission' ? t('Reconnect to check your confirmed change.', 'Kết nối lại để kiểm tra thay đổi đã xác nhận.') : t('Your request is kept. Do not create it again.', 'Yêu cầu đã được giữ. Không tạo lại để tránh trùng.');
  return <View style={{ ...surfaceDepth(theme.dark, 'card'), borderRadius: 16, padding: 12, gap: 8, backgroundColor: theme.colors.surfaceVariant }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {working ? <ActivityIndicator size={20} /> : <AppIcon name={recovery.state === 'waiting' ? 'clock-outline' : 'alert-circle-outline'} size={22} color={theme.colors.primary} />}
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" variant="titleSmall" style={{ flex: 1 }}>{title}</Text>
    </View>
    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{description}</Text>
    {checkFailed && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: theme.colors.error }}>{t('Could not check. Try again.', 'Chưa kiểm tra được. Vui lòng thử lại.')}</Text>}
    {waiting && <Text variant="bodySmall">{t('Check after', 'Kiểm tra sau')} {new Date(recovery.retryAt!).toLocaleTimeString(language === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</Text>}
    {!!detail && <>
      <Button contentStyle={{ minHeight: 48 }} accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}>{expanded ? t('Hide details', 'Ẩn chi tiết') : t('View details', 'Xem chi tiết')}</Button>
      {expanded && <Text variant="bodySmall">{detail}</Text>}
    </>}
    {!!recovery.action && (recovery.action === 'reconnect' ? !!onReconnect : !!onCheck) && <Button mode="contained" disabled={working || waiting} loading={checking}
      accessibilityState={{ busy: working, disabled: working || waiting }} contentStyle={{ minHeight: 48 }} onPress={() => {
        if (lock.current || working || waiting) return;
        if (recovery.action === 'reconnect') { onReconnect?.(); return; }
        lock.current = true; setChecking(true); setCheckFailed(false);
        void (async () => {
          try { await onCheck?.(); }
          catch { if (alive.current) setCheckFailed(true); }
          finally { lock.current = false; if (alive.current) setChecking(false); }
        })();
      }}>{recovery.action === 'reconnect' ? t('Reconnect', 'Cấp lại quyền') : t('Check status', 'Kiểm tra trạng thái')}</Button>}
  </View>;
}

export function CalendarBatchResult({ child, destination, writing, error }: { child: CreateChild; destination: string; writing: boolean; error?: string }) {
  const theme = useTheme(), { t } = usePreferences();
  const uncertain = child.state === 'unknown' || child.state === 'sending' && !writing;
  const saved = child.state === 'done';
  const label = saved ? t('Saved', 'Đã lưu') : uncertain ? t('Not confirmed', 'Chưa xác nhận') : child.state === 'sending' ? t('Saving…', 'Đang lưu…') : child.state === 'failed' ? t('Not sent', 'Chưa gửi được') : t('Not sent yet', 'Chưa gửi');
  return <View style={{ ...surfaceDepth(theme.dark, 'card'), padding: 12, gap: 6, borderRadius: 14, backgroundColor: theme.colors.surfaceVariant }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <AppIcon name={saved ? 'check' : uncertain || child.state === 'sending' ? 'clock-outline' : 'alert-circle-outline'} color={theme.colors.primary} size={20} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text variant="labelLarge">{destination}</Text>
        <Text accessibilityLiveRegion="polite" variant="bodySmall">{label}</Text>
      </View>
    </View>
    {uncertain && <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('Check the source calendar. This copy will not be sent again.', 'Kiểm tra lịch nguồn. Bản này sẽ không được gửi lại.')}</Text>}
    {saved && child.reminderUnconfirmed && <Text variant="bodySmall" style={{ color: theme.colors.error }}>{t('Reminder not confirmed', 'Chưa xác nhận được lời nhắc')}</Text>}
    {child.state === 'failed' && !!error && <Text variant="bodySmall" style={{ color: theme.colors.error }}>{error}</Text>}
  </View>;
}
