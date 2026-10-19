import { selectDevicePolicy, type DeviceState, type ProcessingPolicy } from './device-policy';

/** Conservative recovery delay is configurable; real-device tuning remains pending. */
export class DevicePolicyController {
  private previous: ProcessingPolicy | null = null;
  private safeSince: number | null = null;
  private lastTime: number | null = null;

  constructor(private readonly recoveryMs = 30_000) {
    if (!Number.isFinite(recoveryMs) || recoveryMs < 0) throw new Error('INVALID_RECOVERY_DELAY');
  }

  evaluate(state: DeviceState, now: number): ProcessingPolicy {
    if (!Number.isFinite(now)) throw new Error('INVALID_CLOCK');
    if (this.lastTime !== null && now < this.lastTime) this.safeSince = null;
    this.lastTime = now;
    const next = selectDevicePolicy(state);
    if (next.mode !== 'standard') {
      // Downgrade/pause immediately. Hysteresis must never defer a safety signal.
      this.previous = next;
      this.safeSince = null;
      return this.clone(next);
    }
    if (this.previous && this.previous.mode !== 'standard') {
      if (this.safeSince === null) this.safeSince = now;
      if (now - this.safeSince < this.recoveryMs) {
        const held: ProcessingPolicy = {
          ...next, mode: 'conservative', ocrMaxLongEdge: 1600,
          // Leaving background/thermal pause allows local work at reduced limits.
          releaseResources: false,
        };
        this.previous = held;
        return this.clone(held);
      }
    }
    this.previous = next;
    this.safeSince = null;
    return this.clone(next);
  }

  reset(): void {
    this.previous = null;
    this.safeSince = null;
    this.lastTime = null;
  }

  private clone(policy: ProcessingPolicy): ProcessingPolicy {
    return { ...policy, reasons: [...policy.reasons] };
  }
}
