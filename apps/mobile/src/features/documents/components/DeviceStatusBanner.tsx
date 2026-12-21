import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Icon, Text, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';
import { deviceWarnings, type DeviceWarning, type DeviceWarningCode } from '../services/device-warnings';

export interface DeviceStatusBannerProps {
  /** Local-only sample, e.g. `createDeviceStatusReader`. Must stay stable across renders. */
  readStatus(): Promise<DeviceStatusSnapshot>;
  intervalMs?: number;
  /** Only while local processing runs: an idle Documents tab shows no device banner and samples nothing. */
  active?: boolean;
}

/** One line explaining why running processing slowed down or paused. Renders nothing when clear or idle. */
export function DeviceStatusBanner({ readStatus, intervalMs = 15_000, active = true }: DeviceStatusBannerProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [warnings, setWarnings] = useState<DeviceWarning[]>([]);

  useEffect(() => {
    if (!active) { setWarnings([]); return; }
    let mounted = true;
    let pending = false;
    const sample = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = deviceWarnings(await readStatus());
        if (mounted) setWarnings(next);
      } catch {
        // A failed reading is not a device problem; keep the last known warnings.
      } finally { pending = false; }
    };
    void sample();
    const timer = setInterval(() => { void sample(); }, intervalMs);
    return () => { mounted = false; clearInterval(timer); };
  }, [readStatus, intervalMs, active]);

  const warning = active ? warnings[0] : undefined;
  if (!warning) return null;
  const blocking = warning.severity === 'blocking';
  return <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 12,
    borderRadius: 14, backgroundColor: blocking ? theme.colors.errorContainer : theme.colors.secondaryContainer }}>
    <Icon source={blocking ? 'alert-circle-outline' : 'information-outline'} size={18}
      color={blocking ? theme.colors.onErrorContainer : theme.colors.onSecondaryContainer} />
    <Text variant="bodyMedium" style={{ flex: 1, color: blocking ? theme.colors.onErrorContainer : theme.colors.onSecondaryContainer }}>
      {warningLabel(warning.code, t)}
    </Text>
  </View>;
}

function warningLabel(code: DeviceWarningCode, t: (...copy: readonly string[]) => string): string {
  const labels: Record<DeviceWarningCode, [string, string]> = {
    'thermal-paused': ['Device is too hot. Processing is paused until it cools down.', 'Máy đang quá nóng. Tạm dừng xử lý đến khi máy mát.'],
    thermal: ['Device is warm. Processing more slowly.', 'Máy hơi nóng. Đang xử lý chậm hơn.'],
    'low-storage': ['Storage almost full.', 'Bộ nhớ gần đầy.'],
    'low-memory': ['Low memory. Close other apps.', 'RAM còn ít. Hãy đóng bớt ứng dụng.'],
    'low-battery': ['Low battery. Processing more slowly.', 'Pin yếu. Đang xử lý chậm hơn.'],
    'battery-saver': ['Battery saver is on. Processing more slowly.', 'Đang tiết kiệm pin. Xử lý chậm hơn.'],
    offline: ['Offline. Files on this device still work.', 'Mất kết nối. Tệp trên máy vẫn dùng được.'],
  };
  return t(...labels[code]);
}
