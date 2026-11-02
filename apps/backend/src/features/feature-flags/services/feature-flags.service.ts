import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import { AdminAuditService } from '../../platform-admin/services/admin-audit.service.js';
import { FLAG_CATALOG, FLAG_KEYS, isFlagKey, type FlagKey } from '../flag-catalog.js';

export interface FlagDocument { _id: FlagKey; enabled: boolean; revision: number; updatedAt: Date; updatedBy: string; reason: string }
export interface FlagUpdate { enabled: boolean; expectedRevision: number; reason: string }

/** Reader freshness: reuse a value for FRESH_MS; after STALE_MS without a successful read, fail closed online. */
export const FLAG_FRESH_MS = 5_000;
export const FLAG_STALE_MS = 30_000;

@Injectable()
export class FeatureFlagsService {
  readonly flags: mongo.Collection<FlagDocument>;
  private cache: { values: Map<FlagKey, boolean>; loadedAt: number } | null = null;
  private loading: Promise<Map<FlagKey, boolean>> | null = null;
  /** Clock seam for freshness tests; not injected. */
  now: () => number = Date.now;
  constructor(@InjectConnection() private readonly connection: Connection, private readonly audit: AdminAuditService) {
    this.flags = connection.db!.collection<FlagDocument>('feature_flags');
  }

  async list() {
    const docs = new Map((await this.flags.find({}).toArray()).map(doc => [doc._id, doc]));
    return FLAG_KEYS.map(key => {
      const doc = docs.get(key);
      return { key, ...FLAG_CATALOG[key], enabled: doc?.enabled ?? true, revision: doc?.revision ?? 0,
        updatedAt: doc?.updatedAt?.toISOString() ?? null, updatedBy: doc?.updatedBy ?? null, reason: doc?.reason ?? null };
    });
  }

  /**
   * Compare-and-set on `revision` plus the audit row in one transaction. A conflicting editor gets
   * 409 and must reload; an audit failure aborts the change, so the UI never shows a fake "saved".
   */
  async update(actorId: string, key: string, input: FlagUpdate) {
    if (!isFlagKey(key)) throw new NotFoundException({ code: 'FLAG_NOT_FOUND' });
    const reason = input.reason.trim();
    let saved: FlagDocument | undefined;
    try {
      await this.connection.transaction(async session => {
        const current = await this.flags.findOne({ _id: key }, { session });
        if ((current?.revision ?? 0) !== input.expectedRevision) throw new ConflictException({ code: 'FLAG_REVISION_CONFLICT', revision: current?.revision ?? 0 });
        const next: FlagDocument = { _id: key, enabled: input.enabled, revision: input.expectedRevision + 1, updatedAt: new Date(), updatedBy: actorId, reason };
        if (current) {
          const changed = await this.flags.updateOne({ _id: key, revision: input.expectedRevision },
            { $set: { enabled: next.enabled, updatedAt: next.updatedAt, updatedBy: actorId, reason }, $inc: { revision: 1 } }, { session });
          if (!changed.modifiedCount) throw new ConflictException({ code: 'FLAG_REVISION_CONFLICT' });
        } else await this.flags.insertOne(next, { session });
        await this.audit.record({ actorId, action: 'flag.update', target: key, before: { enabled: current?.enabled ?? true, revision: input.expectedRevision },
          after: { enabled: next.enabled, revision: next.revision }, reason }, session);
        saved = next;
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      // Concurrent first writes race on the insert; the loser reloads like any other conflict.
      if ((error as { code?: unknown } | null)?.code === 11000) throw new ConflictException({ code: 'FLAG_REVISION_CONFLICT' });
      throw new ServiceUnavailableException({ code: 'FLAG_STORE_UNAVAILABLE' });
    }
    this.cache = null; // This process sees its own change immediately; others within FLAG_FRESH_MS.
    const value = saved as FlagDocument | undefined;
    if (!value) throw new ServiceUnavailableException({ code: 'FLAG_STORE_UNAVAILABLE' });
    return { key, enabled: value.enabled, revision: value.revision, updatedAt: value.updatedAt.toISOString() };
  }

  /** Effective flag values for gates. Missing docs mean "not switched off" (true). */
  async snapshot(): Promise<Record<FlagKey, boolean>> {
    const values = await this.read();
    return Object.fromEntries(FLAG_KEYS.map(key => [key, values.get(key) ?? false])) as Record<FlagKey, boolean>;
  }
  async isEnabled(key: FlagKey) { return (await this.read()).get(key) ?? false; }
  async assert(...keys: FlagKey[]) {
    const values = await this.read();
    const off = keys.find(key => !values.get(key));
    if (off) throw new ServiceUnavailableException({ code: 'FEATURE_DISABLED', feature: off });
  }

  private async read(): Promise<Map<FlagKey, boolean>> {
    const now = this.now();
    if (this.cache && now - this.cache.loadedAt < FLAG_FRESH_MS) return this.cache.values;
    this.loading ??= this.load().finally(() => { this.loading = null; });
    try { return await this.loading; }
    catch {
      if (this.cache && now - this.cache.loadedAt < FLAG_STALE_MS) return this.cache.values;
      // Stale/unknown: every online flag reads false (E-29). Callers keep cleanup/local paths.
      return new Map();
    }
  }
  private async load() {
    const docs = await this.flags.find({}, { projection: { enabled: 1 }, maxTimeMS: 2000 }).toArray();
    const stored = new Map(docs.map(doc => [doc._id, doc.enabled === true]));
    const values = new Map(FLAG_KEYS.map(key => [key, stored.get(key) ?? true]));
    this.cache = { values, loadedAt: this.now() };
    return values;
  }
}
