import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Redis } from 'ioredis';
import { FeatureFlagsService } from '../../feature-flags/services/feature-flags.service.js';

const JOB_STATES = ['uploading', 'waiting_handler', 'dispatch_pending', 'queued', 'processing', 'succeeded', 'failed', 'cancelled', 'deletion_pending', 'deleted', 'expired'] as const;
const DAY = 86_400_000;
const startedAt = new Date();

/**
 * Read-only operational view (architecture: platform-admin). Counts and health only: no user
 * content, tokens, emails or job payloads; no rollback, Docker or write action from here (BR-23).
 */
@Injectable()
export class AdminStatusService implements OnModuleDestroy {
  private redis?: Redis;
  constructor(@InjectConnection() private readonly connection: Connection, private readonly flags: FeatureFlagsService) {}
  onModuleDestroy() { this.redis?.disconnect(); }

  async status() {
    const [database, worker, jobs, push, reports, flags] = await Promise.all([
      this.database(), this.worker(), this.jobs(), this.push(), this.reports(), this.flags.snapshot(),
    ]);
    const env = process.env;
    return {
      version: 1, generatedAt: new Date().toISOString(),
      release: { image: env.LENS_RELEASE_IMAGE || null, apiStartedAt: startedAt.toISOString(), node: process.version },
      database, worker, jobs, push, reports,
      // `configured` is the deployment (env) gate; `flag` is the admin kill switch. Effective = both.
      features: {
        chat: { configured: env.LENS_CHAT_ENABLED === 'true', flag: flags.chat },
        ragIndex: { configured: env.LENS_RAG_INDEX_ENABLED === 'true', flag: flags.ragIndex },
        ragAnswer: { configured: env.LENS_RAG_INDEX_ENABLED === 'true' && env.LENS_RAG_ANSWERING_ENABLED === 'true', flag: flags.ragAnswer },
        calendarDraft: { configured: env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true', flag: flags.calendarDraft },
        cloudJobs: { configured: true, flag: flags.cloudJobs },
        jobReadyPush: { configured: env.FCM_ENABLED === 'true', flag: flags.jobReadyPush },
      },
      ai: { provider: env.AI_PROVIDER || null },
    };
  }

  private async database() {
    const started = performance.now();
    try {
      if (this.connection.readyState !== 1) return { ok: false, latencyMs: null };
      await this.connection.db!.admin().ping();
      return { ok: true, latencyMs: Math.round(performance.now() - started) };
    } catch { return { ok: false, latencyMs: null }; }
  }

  /** Same readiness rule as the integration capability probe: singleton owner + fresh heartbeat. */
  private async worker() {
    const url = process.env.REDIS_URL;
    if (!url) return { configured: false, ready: false, heartbeatAgeMs: null };
    try {
      if (!this.redis) {
        this.redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 2000 });
        this.redis.on('error', () => undefined); // Errors can contain the connection URL; never log them.
      }
      if (this.redis.status === 'wait' || this.redis.status === 'end') await this.redis.connect();
      const [owner, raw] = await this.redis.mget('lens-worker:singleton', 'lens-worker:health');
      const data = raw ? JSON.parse(raw) as { owner?: string; at?: number; running?: boolean; maintenanceAgeMs?: number } : null;
      const age = data && Number.isFinite(data.at) ? Date.now() - Number(data.at) : null;
      const ready = !!owner && data?.owner === owner && data.running === true && age !== null && age < 30_000 && Number(data.maintenanceAgeMs) < 120_000;
      return { configured: true, ready, heartbeatAgeMs: age };
    } catch { return { configured: true, ready: false, heartbeatAgeMs: null }; }
  }

  private async jobs() {
    try {
      const collection = this.connection.db!.collection('document_jobs');
      // Per-state counts use the existing {state, expiresAt} index; no unbounded scan.
      const counts = await Promise.all(JOB_STATES.map(state => collection.countDocuments({ state }, { maxTimeMS: 2000 })));
      return { ok: true, byState: Object.fromEntries(JOB_STATES.map((state, index) => [state, counts[index]])) };
    } catch { return { ok: false, byState: null }; }
  }

  private async push() {
    try {
      const rows = await this.connection.db!.collection('document_job_completions').aggregate<{ _id: string | null; count: number }>([
        { $match: { createdAt: { $gte: new Date(Date.now() - DAY) } } },
        { $group: { _id: '$push.state', count: { $sum: 1 } } },
      ], { maxTimeMS: 2000 }).toArray();
      return { ok: true, last24h: Object.fromEntries(rows.map(row => [row._id ?? 'pending', row.count])) };
    } catch { return { ok: false, last24h: null }; }
  }

  private async reports() {
    try { return { ok: true, open: await this.connection.db!.collection('ai_reports').countDocuments({ status: 'open' }, { maxTimeMS: 2000 }) }; }
    catch { return { ok: false, open: null }; }
  }
}
