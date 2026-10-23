import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';
import { deviceWarnings, type DeviceWarning, type DeviceWarningCode } from '../services/device-warnings';

export interface DeviceStatusBannerProps {
  /** Local-only sample, e.g. `createDeviceStatusReader`. Must stay stable across renders. */
  readStatus(): Promise<DeviceStatusSnapshot>;
  intervalMs?: number;
}

/** Explains slowdowns/pauses before the user starts or while processing runs. Renders nothing when clear. */
export function DeviceStatusBanner({ readStatus, intervalMs = 15_000 }: DeviceStatusBannerProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [warnings, setWarnings] = useState<DeviceWarning[]>([]);

  useEffect(() => {
    let active = true;
    let pending = false;
    const sample = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = deviceWarnings(await readStatus());
        if (active) setWarnings(next);
      } catch {
        // A failed reading is not a device problem; keep the last known warnings.
      } finally { pending = false; }
    };
    void sample();
    const timer = setInterval(() => { void sample(); }, intervalMs);
    return () => { active = false; clearInterval(timer); };
  }, [readStatus, intervalMs]);

  if (!warnings.length) return null;
  return <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
    {warnings.map((warning) => <View key={warning.code} style={{ padding: 12, borderRadius: 12,
      backgroundColor: warning.severity === 'blocking' ? theme.colors.errorContainer : theme.colors.secondaryContainer }}>
      <Text variant="titleSmall" style={{ color: warning.severity === 'blocking' ? theme.colors.onErrorContainer : theme.colors.onSecondaryContainer }}>
        {warningLabel(warning.code, t)}
      </Text>
    </View>)}
  </View>;
}

function warningLabel(code: DeviceWarningCode, t: (...copy: readonly string[]) => string): string {
  const labels: Record<DeviceWarningCode, [string, string]> = {
    'thermal-paused': ['Device is too hot. Processing is paused until it cools down.', 'Máy đang quá nóng. Tạm dừng xử lý đến khi máy nguội.'],
    thermal: ['Device is warm. Processing runs at reduced quality.', 'Máy đang nóng. Xử lý chạy ở chất lượng thấp hơn.'],
    'low-storage': ['Storage is almost full. Free space before adding files.', 'Bộ nhớ gần đầy. Hãy giải phóng dung lượng trước khi thêm tệp.'],
    'low-memory': ['Memory is low. Close other apps for faster processing.', 'RAM đang thấp. Đóng ứng dụng khác để xử lý nhanh hơn.'],
    'low-battery': ['Battery is low. Processing is reduced to save power.', 'Pin yếu. Giảm mức xử lý để tiết kiệm pin.'],
    'battery-saver': ['Battery saver is on. Processing is reduced.', 'Đang bật tiết kiệm pin. Mức xử lý được giảm.'],
    offline: ['No connection. On-device processing still works; AI and cloud need a connection.', 'Không có mạng. Vẫn xử lý được trên máy; AI và cloud cần kết nối.'],
  };
  return t(...labels[code]);
}
