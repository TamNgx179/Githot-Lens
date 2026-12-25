import assert from 'node:assert/strict';
import { selectDevicePolicy, type DeviceState } from '../services/device-policy';

const healthy: DeviceState = { totalRamBytes: 12_000_000_000, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none', foreground: true };

test('RAM tier boundaries use BR-41 decimal GB and never enable unmeasured parallelism', () => {
  for (const [bytes, tier] of [[4_000_000_000, 'low'], [4_000_000_001, 'medium'], [8_000_000_000, 'medium'], [8_000_000_001, 'high']] as const) {
    const policy = selectDevicePolicy({ ...healthy, totalRamBytes: bytes });
    assert.equal(policy.ramTier, tier);
    assert.equal(policy.pageConcurrency, 1);
    assert.equal(policy.checkpointEveryPage, true);
  }
});

test('low memory, low battery, saver and heat override high RAM', () => {
  for (const override of [{ lowMemory: true }, { batteryPercent: 19 }, { batterySaver: true }, { thermal: 'moderate' }] as const) {
    const policy = selectDevicePolicy({ ...healthy, ...override });
    assert.equal(policy.mode, 'conservative');
    assert.equal(policy.ocrMaxLongEdge, 1600);
    assert.equal(policy.maxPixelsPerPdfPage, 1300000);
  }
  assert.equal(selectDevicePolicy({ ...healthy, batteryPercent: 20 }).mode, 'standard');
  assert.equal(selectDevicePolicy(healthy).maxPixelsPerPdfPage, 2000000);
});

test('severe and higher thermal levels pause and request resource release', () => {
  for (const thermal of ['severe', 'critical', 'emergency', 'shutdown'] as const) {
    const policy = selectDevicePolicy({ ...healthy, thermal });
    assert.equal(policy.mode, 'paused');
    assert.equal(policy.releaseResources, true);
    assert.ok(policy.reasons.includes('thermal'));
  }
});

test('missing or invalid sensors fall back without blocking local processing', () => {
  for (const override of [{ totalRamBytes: null }, { totalRamBytes: NaN }, { totalRamBytes: Infinity }, { totalRamBytes: -1 }, { lowMemory: null }, { batteryPercent: null }, { batteryPercent: -1 }, { batteryPercent: 101 }, { batteryPercent: NaN }, { batterySaver: null }, { thermal: null }]) {
    const policy = selectDevicePolicy({ ...healthy, ...override });
    assert.equal(policy.mode, 'conservative');
    assert.ok(policy.reasons.includes('unknown-sensor'));
  }
});

test('background pauses; foreground reevaluation retains current safety guards', () => {
  const background = selectDevicePolicy({ ...healthy, foreground: false });
  assert.equal(background.mode, 'paused');
  assert.equal(background.releaseResources, true);
  assert.equal(selectDevicePolicy({ ...healthy, lowMemory: true }).mode, 'conservative');
  assert.equal(selectDevicePolicy(healthy).mode, 'standard');
});

test('policy evaluation leaves input unchanged and creates no upload instruction', () => {
  const snapshot = Object.freeze({ ...healthy });
  const policy = selectDevicePolicy(snapshot);
  assert.deepEqual(snapshot, healthy);
  assert.equal('upload' in policy, false);
  assert.equal('provider' in policy, false);
});
