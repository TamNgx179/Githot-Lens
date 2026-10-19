import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { CalendarConfig } from './calendar.config.js';

/** Producer only. Mongo remains the durable outbox; the single worker rescues missed dispatches. */
@Injectable()
export class CalendarDispatch implements OnModuleDestroy {
  private queue?: Queue;
  constructor(private readonly config: CalendarConfig) {}
  async enqueue(id: string, runCount: number, dueAt = new Date()) {
    try {
      if (!this.queue) {
        const uri = new URL(this.config.redisUrl);
        this.queue = new Queue('lens-jobs', { connection: {
          host: uri.hostname, port: Number(uri.port || 6379), username: uri.username || undefined,
          password: uri.password || undefined, db: Number(uri.pathname.slice(1) || 0),
          ...(uri.protocol === 'rediss:' ? { tls: {} } : {}),
          maxRetriesPerRequest: 1, connectTimeout: 1000, commandTimeout: 1500, enableOfflineQueue: false, retryStrategy: () => null,
        } });
        this.queue.on('error', () => { /* Never log connection URLs or provider data. */ });
      }
      await this.queue.waitUntilReady();
      const queued = await this.queue.add('calendar', { id }, { priority: 2, jobId: `${id}-${runCount}`, delay: Math.max(0, dueAt.getTime() - Date.now()), attempts: 1,
        removeOnComplete: { count: 500 }, removeOnFail: { count: 500 } });
      if (dueAt.getTime() <= Date.now() && await queued.isDelayed()) await queued.promote();
    } catch {
      // A failed notification must not turn a committed write into a failed HTTP response.
      const queue = this.queue; this.queue = undefined;
      if (queue) await queue.disconnect().catch(() => undefined);
    }
  }
  async onModuleDestroy() { await this.queue?.close(); }
}
