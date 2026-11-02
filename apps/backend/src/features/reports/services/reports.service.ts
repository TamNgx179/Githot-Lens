import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { AdminAuditService } from '../../platform-admin/services/admin-audit.service.js';
import { REPORT_LIMITS, type CreateReportDto, type ReportReason, type TriageReportDto } from '../dto/create-report.dto.js';

type ReportStatus = 'open' | 'reviewed' | 'dismissed';
export interface AiReport {
  _id: string; ownerId: string; clientReportId: string; kind: 'ai-answer'; reason: ReportReason;
  excerpt: string; note: string; model: string | null; consentVersion: string; status: ReportStatus;
  createdAt: Date; purgeAt: Date; triagedAt?: Date;
}
const DAY = 86_400_000;
// Crockford base32 without I/L/O/U: readable over the phone/email when the user contacts support.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const receiptId = () => 'R-' + Array.from(randomBytes(10), byte => ALPHABET[byte % 32]).join('');
const RECEIPT = /^R-[0-9A-HJKMNP-TV-Z]{10}$/;
const CURSOR = /^\d{13}:R-[0-9A-HJKMNP-TV-Z]{10}$/;
/** Admin view never needs the account id; a stable short reference groups reports from one owner. */
const ownerRef = (ownerId: string) => createHash('sha256').update('lens-report-owner:' + ownerId).digest('hex').slice(0, 10);

@Injectable()
export class ReportsService implements OnModuleInit {
  readonly reports: mongo.Collection<AiReport>;
  constructor(@InjectConnection() private readonly connection: Connection, private readonly audit: AdminAuditService) {
    this.reports = connection.db!.collection<AiReport>('ai_reports');
  }
  async onModuleInit() {
    await this.reports.createIndex({ ownerId: 1, clientReportId: 1 }, { unique: true });
    await this.reports.createIndex({ ownerId: 1, createdAt: -1 });
    await this.reports.createIndex({ status: 1, createdAt: -1, _id: -1 });
    await this.reports.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  }

  async create(ownerId: string, dto: CreateReportDto) {
    const excerpt = dto.excerpt.trim(), note = (dto.note ?? '').trim();
    if (!excerpt) throw new BadRequestException({ code: 'REPORT_EXCERPT_REQUIRED' });
    try {
      const existing = await this.reports.findOne({ ownerId, clientReportId: dto.clientReportId });
      if (existing) return this.receipt(existing, true);
      const recent = await this.reports.countDocuments({ ownerId, createdAt: { $gt: new Date(Date.now() - DAY) } });
      if (recent >= REPORT_LIMITS.perOwnerPerDay) throw new HttpException({ code: 'REPORT_RATE_LIMIT' }, 429);
      const now = new Date();
      const report: AiReport = { _id: receiptId(), ownerId, clientReportId: dto.clientReportId, kind: 'ai-answer', reason: dto.reason,
        excerpt, note, model: dto.model ?? null, consentVersion: dto.consentVersion, status: 'open', createdAt: now,
        purgeAt: new Date(+now + REPORT_LIMITS.retentionDays * DAY) };
      try { await this.reports.insertOne(report); }
      catch (error) {
        // Concurrent resend of the same clientReportId: return the winner's receipt, not a duplicate.
        if ((error as { code?: unknown }).code !== 11000) throw error;
        const winner = await this.reports.findOne({ ownerId, clientReportId: dto.clientReportId });
        if (!winner) throw error;
        return this.receipt(winner, true);
      }
      return this.receipt(report, false);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({ code: 'REPORT_UNAVAILABLE' });
    }
  }
  private receipt(report: AiReport, duplicate: boolean) {
    return { receiptId: report._id, status: 'received' as const, receivedAt: report.createdAt.toISOString(), duplicate };
  }

  async list(status: string | undefined, before?: string, limit = 30) {
    const wanted: ReportStatus = status === 'reviewed' || status === 'dismissed' ? status : 'open';
    const size = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100);
    const filter: mongo.Filter<AiReport> = { status: wanted };
    if (before) {
      if (!CURSOR.test(before)) throw new BadRequestException({ code: 'CURSOR_INVALID' });
      const index = before.indexOf(':'), at = new Date(Number(before.slice(0, index))), id = before.slice(index + 1);
      filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }];
    }
    const rows = await this.reports.find(filter).sort({ createdAt: -1, _id: -1 }).limit(size + 1).toArray();
    const page = rows.slice(0, size), last = page[page.length - 1];
    return {
      items: page.map(row => ({ id: row._id, createdAt: row.createdAt.toISOString(), reason: row.reason, excerpt: row.excerpt, note: row.note,
        model: row.model, status: row.status, ownerRef: ownerRef(row.ownerId), triagedAt: row.triagedAt?.toISOString() ?? null })),
      next: rows.length > size && last ? `${+last.createdAt}:${last._id}` : null,
    };
  }

  /** Status change + audit in one transaction; only open reports can be triaged (no silent overwrite). */
  async triage(actorId: string, id: string, dto: TriageReportDto) {
    if (!RECEIPT.test(id)) throw new NotFoundException({ code: 'REPORT_NOT_FOUND' });
    const reason = dto.reason.trim();
    try {
      await this.connection.transaction(async session => {
        const changed = await this.reports.updateOne({ _id: id, status: 'open' }, { $set: { status: dto.status, triagedAt: new Date() } }, { session });
        if (!changed.matchedCount) {
          const exists = await this.reports.countDocuments({ _id: id }, { session });
          throw exists ? new ConflictException({ code: 'REPORT_ALREADY_TRIAGED' }) : new NotFoundException({ code: 'REPORT_NOT_FOUND' });
        }
        await this.audit.record({ actorId, action: 'report.triage', target: id, before: { status: 'open' }, after: { status: dto.status }, reason }, session);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({ code: 'REPORT_UNAVAILABLE' });
    }
    return { id, status: dto.status };
  }
}
