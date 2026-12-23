import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Redis } from 'ioredis';
import { FeatureFlagsService } from '../../feature-flags/services/feature-flags.service.js';
import { AiGateway } from '../../ai/ai-gateway.service.js';
import { AdminAuditService } from './admin-audit.service.js';
import { ZaloBotConfig } from '../../zalo-bot/zalo-bot.config.js';
import { ZaloBotStore } from '../../zalo-bot/zalo-bot.store.js';
import { CalendarQuota } from '../../calendar/calendar.quota.js';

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
  constructor(@InjectConnection() private readonly connection: Connection, private readonly flags: FeatureFlagsService,
    private readonly modules: ModuleRef, private readonly audit: AdminAuditService) {}
  onModuleDestroy() { this.redis?.disconnect(); }

  async status() {
    const [database, worker, jobs, push, reports, flags, rag, gate, accountCleanup, usage, calendarLimits, zalo] = await Promise.all([
      this.database(), this.worker(), this.jobs(), this.push(), this.reports(), this.flags.snapshot(), this.rag(), this.gate(), this.accountCleanup(), this.usage(), this.calendarLimits(), this.zalo(),
    ]);
    const env = process.env;
    return {
      version: 1, generatedAt: new Date().toISOString(),
      release: { image: env.LENS_RELEASE_IMAGE || null, apiStartedAt: startedAt.toISOString(), node: process.version },
      database, worker, jobs, push, reports, rag, accountCleanup,
      rateLimits: { calendar: calendarLimits, zalo },
      // `configured` is the deployment (env) gate; `flag` is the admin kill switch. Effective = both.
      features: {
        chat: { configured: env.LENS_CHAT_ENABLED === 'true', flag: flags.chat },
        ragIndex: { configured: env.LENS_RAG_INDEX_ENABLED === 'true', flag: flags.ragIndex },
        ragAnswer: { configured: env.LENS_RAG_INDEX_ENABLED === 'true' && env.LENS_RAG_ANSWERING_ENABLED === 'true', flag: flags.ragAnswer },
        calendarDraft: { configured: env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true', flag: flags.calendarDraft },
        cloudJobs: { configured: true, flag: flags.cloudJobs },
        jobReadyPush: { configured: env.FCM_ENABLED === 'true', flag: flags.jobReadyPush },
      },
      // `gate`: shared cooldown/quota pause per provider (null when AI is not configured in this deployment).
      // `usage`: last 7 UTC days of counts per provider/model (no user or content); null = no AI module or store down.
      ai: { provider: env.AI_PROVIDER || null, fallback: env.AI_FALLBACK_PROVIDER || null, gate, usage },
    };
  }

  private async calendarLimits() {
    let quota: CalendarQuota;
    try { quota = this.modules.get(CalendarQuota, { strict: false }); }
    catch { return { configured: false, ok: false }; }
    try { return await quota.monitoring(); }
    catch { return { configured: true, ok: false }; }
  }

  /** Zalo has no API for the remaining quota: these are the bot's own counts against the configured plan. */
  private async zalo() {
    try {
      const config = this.modules.get(ZaloBotConfig, { strict: false });
      return { configured: config.ready(), ok: true, ...await this.modules.get(ZaloBotStore, { strict: false }).usageSummary(config.limits) };
    } catch { return { configured: false, ok: false }; }
  }
  /** Lets the next bot reply try Zalo again, for example after the plan was raised. Audited first, like resumeProvider. */
  async retryZalo(actorId: string, reason: string) {
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < 5 || trimmed.length > 200) throw new BadRequestException({ code: 'REASON_REQUIRED' });
    const before = await this.zalo();
    if (!before.ok || !('retryAt' in before) || !before.retryAt) throw new ConflictException({ code: 'ZALO_NOT_PAUSED' });
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(() => this.audit.record({ actorId, action: 'zalo.retry', target: 'zalo-bot', before: { retryAt: before.retryAt }, after: { retryAt: null }, reason: trimmed }, session));
    } finally { await session.endSession(); }
    await this.modules.get(ZaloBotStore, { strict: false }).retryReplies();
    return { retrying: true };
  }

  private async accountCleanup() {
    try {
      const rows = await this.connection.db!.collection('account_cleanup').aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$state', count: { $sum: 1 } } },
      ], { maxTimeMS: 2000 }).toArray();
      return { ok: true, pending: rows.find(row => row._id === 'pending')?.count || 0,
        attention: rows.find(row => row._id === 'attention')?.count || 0 };
    } catch { return { ok: false, pending: null, attention: null }; }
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

  /** AI is an optional module: resolve it lazily instead of forcing AiModule into every deployment. */
  private gateway(): AiGateway | null {
    try { return this.modules.get(AiGateway, { strict: false }); } catch { return null; }
  }

  private async usage() {
    try { return await this.gateway()?.usageSummary(7) ?? null; } catch { return null; }
  }

  private async gate() {
    try { return await this.gateway()?.gateStatus() ?? null; } catch { return null; }
  }

  /**
   * Operator clears a provider pause after the quota was restored at the provider. The audit row and
   * the resume are not one transaction (Redis + Mongo), so the audit is written first: a resume that
   * then fails is reported as an error and leaves an audit row, never an unaudited resume.
   */
  async resumeProvider(actorId: string, provider: string, reason: string) {
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length < 5 || trimmed.length > 200) throw new BadRequestException({ code: 'REASON_REQUIRED' });
    const gateway = this.gateway();
    const before = (await gateway?.gateStatus().catch(() => null))?.find(item => item.id === provider);
    if (!gateway || !before) throw new NotFoundException({ code: 'PROVIDER_UNKNOWN' });
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(() => this.audit.record({ actorId, action: 'ai.resume', target: `${before.id}:${before.model}`,
        before: { blocked: before.blocked, reason: before.reason, retryAt: before.retryAt }, after: { blocked: false }, reason: trimmed }, session));
    } finally { await session.endSession(); }
    try { await gateway.resumeProvider(provider); } catch { throw new ServiceUnavailableException({ code: 'GATE_UNAVAILABLE' }); }
    return { provider: before.id, model: before.model, blocked: false };
  }

  /** Counts only. `expired` > 0 for long means the worker sweep is not running. */
  private async rag() {
    try {
      const collection = this.connection.db!.collection('rag_indexes'), now = new Date();
      const [live, expired] = await Promise.all([
        collection.countDocuments({ expiresAt: { $gt: now } }, { maxTimeMS: 2000 }),
        collection.countDocuments({ expiresAt: { $lte: now } }, { maxTimeMS: 2000 }),
      ]);
      return { ok: true, live, expiredPendingCleanup: expired };
    } catch { return { ok: false, live: null, expiredPendingCleanup: null }; }
  }

  private async reports() {
    try { return { ok: true, open: await this.connection.db!.collection('ai_reports').countDocuments({ status: 'open' }, { maxTimeMS: 2000 }) }; }
    catch { return { ok: false, open: null }; }
  }
}
