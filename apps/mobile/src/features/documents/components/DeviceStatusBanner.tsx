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
    'thermal-paused': ['Device too hot. paused.', 'Máy quá nóng. tạm dừng.'],
    thermal: ['Device warm. reduced quality.', 'Máy nóng. giảm chất lượng.'],
    'low-storage': ['Storage almost full.', 'Bộ nhớ gần đầy.'],
    'low-memory': ['Low memory. Close other apps.', 'RAM còn ít. Hãy đóng bớt ứng dụng.'],
    'low-battery': ['Low battery. reduced processing.', 'Pin yếu. giảm mức xử lý.'],
    'battery-saver': ['Battery saver on. reduced processing.', 'Tiết kiệm pin. giảm mức xử lý.'],
    offline: ['Offline. Online processing is unavailable.', 'Mất kết nối. Bạn vẫn có thể xem tài liệu trên máy.'],
  };
  return t(...labels[code]);
}
