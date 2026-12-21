import type { DeviceState } from '../services/device-policy';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';
import { deviceWarnings, LOW_STORAGE_BYTES } from '../services/device-warnings';

const calm: DeviceState = { totalRamBytes: 8e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none', foreground: true };
const snapshot = (state: Partial<DeviceState> = {}, extra: Partial<DeviceStatusSnapshot> = {}): DeviceStatusSnapshot => ({
  state: { ...calm, ...state }, availableStorageBytes: 5e9, network: { connected: true, transport: 'wifi', metered: false }, ...extra,
});
const codes = (value: DeviceStatusSnapshot) => deviceWarnings(value).map((warning) => warning.code);

describe('device warnings', () => {
  it('shows nothing for a healthy device', () => {
    expect(deviceWarnings(snapshot())).toEqual([]);
  });

  it('separates a warm device from one hot enough to pause processing', () => {
    expect(codes(snapshot({ thermal: 'light' }))).toEqual([]);
    expect(deviceWarnings(snapshot({ thermal: 'moderate' }))).toEqual([{ code: 'thermal', severity: 'warning' }]);
    for (const thermal of ['severe', 'critical', 'emergency', 'shutdown'] as const) {
      expect(deviceWarnings(snapshot({ thermal }))).toEqual([{ code: 'thermal-paused', severity: 'blocking' }]);
    }
  });

  it('uses the same storage floor as native inspection', () => {
    expect(codes(snapshot({}, { availableStorageBytes: LOW_STORAGE_BYTES }))).toEqual([]);
    expect(deviceWarnings(snapshot({}, { availableStorageBytes: LOW_STORAGE_BYTES - 1 }))).toEqual([{ code: 'low-storage', severity: 'blocking' }]);
    expect(deviceWarnings(snapshot({}, { availableStorageBytes: 0 }))).toEqual([{ code: 'low-storage', severity: 'blocking' }]);
  });

  it('warns on battery below 20 percent, battery saver and low memory', () => {
    expect(codes(snapshot({ batteryPercent: 20 }))).toEqual([]);
    expect(codes(snapshot({ batteryPercent: 19, batterySaver: true, lowMemory: true }))).toEqual(['low-memory', 'low-battery', 'battery-saver']);
  });

  it('reports offline only when Android confirms no validated connection', () => {
    expect(codes(snapshot({}, { network: { connected: false, transport: 'none', metered: null } }))).toEqual(['offline']);
    expect(codes(snapshot({}, { network: { connected: null, transport: null, metered: null } }))).toEqual([]);
  });

  it('does not present unknown sensors as device problems and orders blocking first', () => {
    expect(codes(snapshot({ totalRamBytes: null, lowMemory: null, batteryPercent: null, batterySaver: null, thermal: null }, { availableStorageBytes: null }))).toEqual([]);
    const all = deviceWarnings(snapshot({ thermal: 'severe', lowMemory: true, batteryPercent: 5 }, { availableStorageBytes: 1 }));
    expect(all.slice(0, 2).every((warning) => warning.severity === 'blocking')).toBe(true);
  });

  it('puts blocking storage ahead of a merely warm device', () => {
    expect(codes(snapshot({ thermal: 'moderate' }, { availableStorageBytes: 1 }))).toEqual(['low-storage', 'thermal']);
  });
});
