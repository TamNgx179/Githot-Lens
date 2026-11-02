import type { DeviceState, ThermalStatus } from './device-policy';
import type { LensDocumentsBinding } from './native-binding';

/** Connectivity class only. null fields mean the reading is unavailable, not offline. */
export interface NetworkState {
  connected: boolean | null;
  transport: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none' | null;
  metered: boolean | null;
}

/** One local reading for warnings; it never authorizes upload or changes processing limits. */
export interface DeviceStatusSnapshot {
  state: DeviceState;
  availableStorageBytes: number | null;
  network: NetworkState;
}

const TRANSPORTS: readonly NonNullable<NetworkState['transport']>[] = ['wifi', 'cellular', 'ethernet', 'other', 'none'];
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
  try {
    const bytes = binding?.getAvailableStorageBytes();
    return typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
  } catch { return null; }
}

/** Missing method (older build), throwing binder or malformed values all read as unknown. */
export function readNetworkState(binding: LensDocumentsBinding | null): NetworkState {
  let raw: unknown = null;
  try { raw = binding?.getNetworkState?.() ?? null; } catch { raw = null; }
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const transport = typeof value.transport === 'string' && TRANSPORTS.includes(value.transport as NetworkState['transport'] & string)
    ? value.transport as NetworkState['transport'] : null;
  return {
    connected: typeof value.connected === 'boolean' ? value.connected : null,
    transport,
    metered: typeof value.metered === 'boolean' ? value.metered : null,
  };
}

/** `readStatus` for DeviceStatusBanner: device, free storage and connectivity in one local sample. */
export function createDeviceStatusReader(options: DeviceStateReaderOptions): () => Promise<DeviceStatusSnapshot> {
  const sample = createDeviceSampler(options);
  return async () => ({
    state: await sample(),
    availableStorageBytes: readAvailableStorage(options.binding),
    network: readNetworkState(options.binding),
  });
}
