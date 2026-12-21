import type { DeviceStatusSnapshot } from './device-state-reader';

export type DeviceWarningCode = 'thermal-paused' | 'thermal' | 'low-memory' | 'low-storage' | 'low-battery' | 'battery-saver' | 'offline';

export interface DeviceWarning {
  code: DeviceWarningCode;
  /** `blocking`: local processing stops or cannot start until the condition clears. */
  severity: 'blocking' | 'warning';
}

/** Matches native inspect(): one maximum-size source copy plus the 64 MiB safety reserve. */
export const LOW_STORAGE_BYTES = 25_000_000 + 64 * 1024 * 1024;
export const LOW_BATTERY_PERCENT = 20;

/**
 * E-65/E-66 user-facing warnings. Mirrors DevicePolicy thresholds so the banner explains why
 * processing slowed down or paused. Unknown readings are not shown as problems here; the policy
 * already treats them conservatively. Ordered most severe first.
 */
export function deviceWarnings(snapshot: DeviceStatusSnapshot): DeviceWarning[] {
  const { state, availableStorageBytes, network } = snapshot;
  const warnings: DeviceWarning[] = [];
  const thermal = state.thermal;
  if (thermal === 'severe' || thermal === 'critical' || thermal === 'emergency' || thermal === 'shutdown') warnings.push({ code: 'thermal-paused', severity: 'blocking' });
  else if (thermal === 'moderate') warnings.push({ code: 'thermal', severity: 'warning' });
  if (availableStorageBytes !== null && availableStorageBytes < LOW_STORAGE_BYTES) warnings.push({ code: 'low-storage', severity: 'blocking' });
  if (state.lowMemory === true) warnings.push({ code: 'low-memory', severity: 'warning' });
  if (state.batteryPercent !== null && state.batteryPercent < LOW_BATTERY_PERCENT) warnings.push({ code: 'low-battery', severity: 'warning' });
  if (state.batterySaver === true) warnings.push({ code: 'battery-saver', severity: 'warning' });
  if (network.connected === false) warnings.push({ code: 'offline', severity: 'warning' });
  // Stable: blocking conditions first, otherwise the order above.
  return [...warnings.filter((warning) => warning.severity === 'blocking'), ...warnings.filter((warning) => warning.severity !== 'blocking')];
}
