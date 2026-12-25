import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Redis } from 'ioredis';
import { CalendarConfig } from '../calendar/calendar.config.js';
import { FeatureFlagsService } from '../feature-flags/services/feature-flags.service.js';
import { CLOUD_PURPOSES, workerPurposes, type CloudPurpose } from './cloud-purpose.js';
import { jobError } from './cloud-job.contract.js';

@Injectable()
export class CloudAvailability implements OnModuleDestroy {
  private redis?: Redis;
  private connecting?: Promise<void>;
  constructor(private readonly config: CalendarConfig, @Optional() private readonly flags?: FeatureFlagsService) {}
  private async supported() {
    try {
      if (!this.config.redisUrl) return [];
      if (!this.redis) {
        this.redis = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1,
          enableOfflineQueue: false, connectTimeout: 2000, commandTimeout: 2000, retryStrategy: () => null });
        this.redis.on('error', () => undefined);
      }
      // Requests arriving during the first connection wait for it instead of reporting the worker as unavailable.
      if (this.redis.status === 'wait' || this.redis.status === 'end') this.connecting = this.redis.connect().finally(() => { this.connecting = undefined; });
      if (this.connecting) await this.connecting;
      const [owner, raw] = await this.redis.mget('lens-worker:singleton', 'lens-worker:health');
      return workerPurposes(owner, raw);
    } catch { return []; }
  }
  async read() {
    const supported = await this.supported();
    const flags = this.flags ? await this.flags.snapshot() : null;
    const enabled = (purpose: CloudPurpose) => (!flags || flags.cloudJobs &&
      (purpose === 'extract-text' || flags[purpose === 'calendar-draft' ? 'calendarDraft' : 'ragIndex']));
    return Object.fromEntries(CLOUD_PURPOSES.map(purpose => {
      const configured = purpose === 'extract-text' ? supported.includes(purpose) : purpose === 'rag-index'
        ? process.env.LENS_RAG_INDEX_ENABLED === 'true'
        : process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true' && ['gemini', 'codex', 'groq'].includes(process.env.AI_PROVIDER ?? '');
      const workerReady = supported.includes(purpose), available = configured && enabled(purpose) && workerReady;
      const reason = !configured ? 'unsupported' : !enabled(purpose) ? 'disabled' : !workerReady ? 'worker_unavailable' : 'ready';
      return [purpose, { configured, workerReady, available, reason }];
    })) as Record<CloudPurpose, { configured: boolean; workerReady: boolean; available: boolean; reason: string }>;
  }
  async assert(purpose: CloudPurpose) { if (!(await this.read())[purpose].available) return jobError('JOB_UNAVAILABLE', 503); }
  onModuleDestroy() { this.redis?.disconnect(); }
}
