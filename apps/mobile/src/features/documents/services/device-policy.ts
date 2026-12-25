export type ThermalStatus = 'none' | 'light' | 'moderate' | 'severe' | 'critical' | 'emergency' | 'shutdown';

/** Local-only readings. null means unavailable; never infer free RAM from total RAM. */
export interface DeviceState {
  totalRamBytes: number | null;
  lowMemory: boolean | null;
  batteryPercent: number | null;
  batterySaver: boolean | null;
  thermal: ThermalStatus | null;
  foreground: boolean;
}

export type PolicyReason = 'unknown-sensor' | 'low-memory' | 'low-battery' | 'battery-saver' | 'thermal' | 'background';

export interface ProcessingPolicy {
  ramTier: 'low' | 'medium' | 'high' | 'unknown';
  mode: 'conservative' | 'standard' | 'paused';
  reasons: PolicyReason[];
  pageConcurrency: 1;
  ocrMaxLongEdge: 1600 | 2400;
  maxPixelsPerPage: 2000000;
  /** Scanned PDF pages are drawn to size. On ten A4 layouts 1.3 million pixels read as well as 2 million (scripts/dev/ocr-pages.mjs). */
  maxPixelsPerPdfPage: 1300000 | 2000000;
  checkpointEveryPage: true;
  releaseResources: boolean;
}

const GB = 1_000_000_000;
const thermalLevels: ThermalStatus[] = ['none', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown'];

/** BR-41/E-65: safety overrides RAM tier. No network or cloud side effects. */
export function selectDevicePolicy(state: DeviceState): ProcessingPolicy {
  const validRam = state.totalRamBytes !== null && Number.isFinite(state.totalRamBytes) && state.totalRamBytes > 0;
  const ramTier = !validRam ? 'unknown' : state.totalRamBytes! <= 4 * GB ? 'low' : state.totalRamBytes! <= 8 * GB ? 'medium' : 'high';
  const validBattery = state.batteryPercent !== null && Number.isFinite(state.batteryPercent) && state.batteryPercent >= 0 && state.batteryPercent <= 100;
  const validThermal = state.thermal !== null && thermalLevels.includes(state.thermal);
  const reasons: PolicyReason[] = [];
  if (!validRam || !validBattery || !validThermal || typeof state.lowMemory !== 'boolean' || typeof state.batterySaver !== 'boolean') reasons.push('unknown-sensor');
  if (state.lowMemory === true) reasons.push('low-memory');
  if (validBattery && state.batteryPercent! < 20) reasons.push('low-battery');
  if (state.batterySaver === true) reasons.push('battery-saver');
  const thermalLevel = validThermal ? thermalLevels.indexOf(state.thermal!) : -1;
  if (thermalLevel >= 1) reasons.push('thermal');
  if (!state.foreground) reasons.push('background');
  const paused = !state.foreground || thermalLevel >= 3;
  const conservative = ramTier === 'low' || ramTier === 'unknown' || reasons.length > 0;
  return {
    ramTier,
    mode: paused ? 'paused' : conservative ? 'conservative' : 'standard',
    reasons,
    // Parallel page processing remains disabled until device POC measurements exist.
    pageConcurrency: 1,
    ocrMaxLongEdge: conservative ? 1600 : 2400,
    maxPixelsPerPage: 2000000,
    maxPixelsPerPdfPage: conservative ? 1300000 : 2000000,
    checkpointEveryPage: true,
    releaseResources: paused,
  };
}
