import { DevicePolicyController } from '../services/device-policy-controller';
import { healthyDevice } from './fixtures';

describe('device policy recovery hysteresis', () => {
  it('downgrades immediately and holds recovery until the delay boundary', () => {
    const policy = new DevicePolicyController();
    expect(policy.evaluate(healthyDevice, 0).mode).toBe('standard');
    expect(policy.evaluate({ ...healthyDevice, lowMemory: true }, 1).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 2).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 30_001).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 30_002).mode).toBe('standard');
  });

  it('resets recovery if memory pressure returns', () => {
    const policy = new DevicePolicyController();
    policy.evaluate({ ...healthyDevice, lowMemory: true }, 0);
    policy.evaluate(healthyDevice, 10);
    policy.evaluate({ ...healthyDevice, lowMemory: true }, 20_000);
    expect(policy.evaluate(healthyDevice, 20_001).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 50_001).mode).toBe('standard');
  });

  it('pauses immediately even while conservative recovery is pending', () => {
    const policy = new DevicePolicyController();
    policy.evaluate({ ...healthyDevice, lowMemory: true }, 0);
    policy.evaluate(healthyDevice, 1);
    expect(policy.evaluate({ ...healthyDevice, thermal: 'critical' }, 2).mode).toBe('paused');
    const resumed = policy.evaluate(healthyDevice, 3);
    expect(resumed.mode).toBe('conservative');
    expect(resumed.releaseResources).toBe(false);
  });

  it('does not accelerate recovery after a clock rollback', () => {
    const policy = new DevicePolicyController();
    policy.evaluate({ ...healthyDevice, lowMemory: true }, 1000);
    policy.evaluate(healthyDevice, 2000);
    expect(policy.evaluate(healthyDevice, 100).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 30_100).mode).toBe('standard');
  });

  it('protects internal reasons from mutation and can reset for another session', () => {
    const policy = new DevicePolicyController();
    const result = policy.evaluate({ ...healthyDevice, lowMemory: true }, 0);
    result.reasons.length = 0;
    policy.reset();
    expect(policy.evaluate(healthyDevice, 1).mode).toBe('standard');
  });

  it('rejects invalid clocks or delays rather than skipping safety guards', () => {
    expect(() => new DevicePolicyController(-1)).toThrow('INVALID_RECOVERY_DELAY');
    expect(() => new DevicePolicyController().evaluate(healthyDevice, NaN)).toThrow('INVALID_CLOCK');
  });

  it('starts resumed work conservatively without depending on previous process memory', () => {
    const policy = new DevicePolicyController();
    policy.requireRecovery();
    expect(policy.evaluate(healthyDevice, 1000).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 30_999).mode).toBe('conservative');
    expect(policy.evaluate(healthyDevice, 31_000).mode).toBe('standard');
  });
});
