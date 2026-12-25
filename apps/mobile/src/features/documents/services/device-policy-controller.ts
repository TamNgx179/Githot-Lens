import { selectDevicePolicy, type DeviceState, type ProcessingPolicy } from './device-policy';

/** Conservative recovery delay is configurable; real-device tuning remains pending. */
export class DevicePolicyController {
  private recovering = false;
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
      this.recovering = true;
      this.safeSince = null;
      return this.clone(next);
    }
    if (this.recovering) {
      if (this.safeSince === null) this.safeSince = now;
      if (now - this.safeSince < this.recoveryMs) {
        const held: ProcessingPolicy = {
          ...next, mode: 'conservative', ocrMaxLongEdge: 1600, maxPixelsPerPdfPage: 1300000,
          // Leaving background/thermal pause allows local work at reduced limits.
          releaseResources: false,
        };
        return this.clone(held);
      }
    }
    this.recovering = false;
    this.safeSince = null;
    return this.clone(next);
  }

  reset(): void {
    this.recovering = false;
    this.safeSince = null;
    this.lastTime = null;
  }

  /** Resumed work starts reduced even when the previous processor died with the app. */
  requireRecovery(): void {
    this.recovering = true;
    this.safeSince = null;
  }

  private clone(policy: ProcessingPolicy): ProcessingPolicy {
    return { ...policy, reasons: [...policy.reasons] };
  }
}
