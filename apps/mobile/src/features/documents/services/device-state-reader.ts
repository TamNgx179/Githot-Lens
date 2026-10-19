import type { DeviceState, ThermalStatus } from './device-policy';
import type { LensDocumentsBinding } from './native-binding';

const THERMAL: readonly ThermalStatus[] = ['none', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown'];

function finitePositive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Converts raw native readings into DeviceState. Each field is validated on its own: one broken
 * sensor becomes `null` (→ conservative policy) without discarding the others. Readings stay on
 * the device; they are never sent to AI, logged with content or used as an identifier.
 */
export function toDeviceState(raw: unknown, foreground: boolean): DeviceState {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const battery = value.batteryPercent;
  return {
    totalRamBytes: finitePositive(value.totalRamBytes),
    lowMemory: typeof value.lowMemory === 'boolean' ? value.lowMemory : null,
    batteryPercent: typeof battery === 'number' && Number.isInteger(battery) && battery >= 0 && battery <= 100 ? battery : null,
    batterySaver: typeof value.batterySaver === 'boolean' ? value.batterySaver : null,
    thermal: typeof value.thermal === 'string' && THERMAL.includes(value.thermal as ThermalStatus) ? value.thermal as ThermalStatus : null,
    foreground,
  };
}

export interface DeviceStateReaderOptions {
  binding: LensDocumentsBinding | null;
  /** Root supplies AppState; background always pauses extraction. */
  isForeground(): boolean;
}

/** `sampleDevice` for DocumentProcessor. A throwing or missing module yields all-unknown readings. */
export function createDeviceSampler(options: DeviceStateReaderOptions): () => Promise<DeviceState> {
  return async () => {
    let raw: unknown = null;
    try { raw = options.binding?.getDeviceState() ?? null; } catch { raw = null; }
    return toDeviceState(raw, options.isForeground());
  };
}

/** Free bytes in app cache, or null when unknown. Unknown is treated as "not enough" by callers. */
export function readAvailableStorage(binding: LensDocumentsBinding | null): number | null {
  try { return finitePositive(binding?.getAvailableStorageBytes()); } catch { return null; }
}
