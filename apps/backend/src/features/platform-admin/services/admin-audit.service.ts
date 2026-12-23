import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type ClientSession, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';

/** Metadata only. Never store report excerpts, prompts, calendar data, tokens or emails here (BR-36). */
export interface AdminAuditEntry {
  _id: string;
  at: Date;
  actorId: string;
  /** role.update rows come from scripts/admin/grant-role.mjs (server-side operator tool). */
  /** mfa.reset rows come from scripts/admin/reset-mfa.mjs. */
  action: 'flag.update' | 'report.triage' | 'role.update' | 'ai.resume' | 'zalo.retry' | 'mfa.enable' | 'mfa.lock' | 'mfa.reset';
  target: string;
  before: Record<string, string | number | boolean | null>;
  after: Record<string, string | number | boolean | null>;
  reason: string;
}
const RETENTION_SECONDS = 400 * 86400;
const CURSOR = /^\d{13}:[0-9a-f-]{36}$/;

@Injectable()
export class AdminAuditService implements OnModuleInit {
  readonly entries: mongo.Collection<AdminAuditEntry>;
  constructor(@InjectConnection() connection: Connection) {
    this.entries = connection.db!.collection<AdminAuditEntry>('admin_audit');
  }
  async onModuleInit() {
    // One TTL index also serves newest-first pagination (scanned backwards).
    await this.entries.createIndex({ at: 1 }, { expireAfterSeconds: RETENTION_SECONDS });
  }
  /** Must run inside the caller's transaction: a mutation without its audit row is never committed (E-29). */
  async record(entry: Omit<AdminAuditEntry, '_id' | 'at'>, session: ClientSession) {
    const value: AdminAuditEntry = { _id: randomUUID(), at: new Date(), ...entry };
    await this.entries.insertOne(value, { session });
    return value;
  }
  async list(before?: string, limit = 50) {
    const size = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
    const filter: mongo.Filter<AdminAuditEntry> = {};
    if (before) {
      if (!CURSOR.test(before)) throw new BadRequestException({ code: 'CURSOR_INVALID' });
      const [ms, id] = before.split(':');
      const at = new Date(Number(ms));
      filter.$or = [{ at: { $lt: at } }, { at, _id: { $lt: id } }];
    }
    const rows = await this.entries.find(filter).sort({ at: -1, _id: -1 }).limit(size + 1).toArray();
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return {
      items: page.map(row => ({ id: row._id, at: row.at.toISOString(), actorId: row.actorId, action: row.action, target: row.target,
        before: row.before, after: row.after, reason: row.reason })),
      next: rows.length > size && last ? `${+last.at}:${last._id}` : null,
    };
  }
}
