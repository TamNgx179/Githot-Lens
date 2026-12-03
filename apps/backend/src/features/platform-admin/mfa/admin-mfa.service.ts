import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { mongo, type Connection, type Model } from 'mongoose';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { AuthSession } from '../../auth/schemas/auth-session.schema.js';
import { User } from '../../users/schemas/user.schema.js';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import type { Principal } from '../../auth/security/session.service.js';
import { AdminAuditService } from '../services/admin-audit.service.js';
import { matchTotp, newTotpSecret, otpauthUri } from './totp.js';

/** A verified admin session stays unlocked this long; then the code is asked again. */
export const ADMIN_MFA_SESSION_MS = 12 * 60 * 60 * 1000;
/** Writes (flags, triage, provider resume) need a code entered within this window (step-up). */
export const ADMIN_MFA_STEP_UP_MS = 15 * 60 * 1000;
export const ADMIN_MFA_MAX_FAILURES = 5;
export const ADMIN_MFA_LOCK_MS = 15 * 60 * 1000;
/** An unfinished enrollment expires; a new setup call simply replaces it. */
export const ADMIN_MFA_PENDING_MS = 10 * 60 * 1000;

export type AdminMfaState = 'setup-required' | 'required' | 'verified';
export interface AdminMfaRecord {
  _id: string; // userId
  state: 'pending' | 'enabled';
  secret: string; // v1.<iv>.<tag>.<ciphertext>, base64url, AES-256-GCM
  lastStep: number;
  failures: number;
  lockedUntil?: Date;
  createdAt: Date;
  enabledAt?: Date;
  pendingExpiresAt?: Date;
}

/**
 * TOTP second factor for the admin API (AC-12). The factor is bound to the Lens session: verifying
 * stamps `adminMfaAt` on that session, so logout/logout-all/password reset (session revoke) drop it.
 * Secrets are encrypted with a key derived from JWT_ACCESS_SECRET (HKDF, separate label); rotating
 * that secret therefore requires re-enrolling admins via scripts/admin/reset-mfa.mjs.
 */
@Injectable()
export class AdminMfaService implements OnModuleInit {
  readonly records: mongo.Collection<AdminMfaRecord>;
  private readonly key: Buffer;
  /** Clock seam for tests. */
  now: () => number = Date.now;
  constructor(@InjectConnection() private readonly connection: Connection,
    @InjectModel(AuthSession.name) private readonly sessions: Model<AuthSession>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly audit: AdminAuditService, config: Configuration) {
    this.records = connection.db!.collection<AdminMfaRecord>('admin_mfa');
    this.key = Buffer.from(hkdfSync('sha256', Buffer.from(config.jwtSecret), Buffer.alloc(0), 'lens-admin-mfa-v1', 32));
  }
  async onModuleInit() {
    // Abandoned enrollments disappear on their own; enabled records have no createdAt TTL.
    await this.records.createIndex({ pendingExpiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  /** State for the session in `principal`; `freshUntil` tells the UI when writes need the code again. */
  async status(principal: Principal) {
    const [record, session] = await Promise.all([
      this.records.findOne({ _id: principal.userId, state: 'enabled' }, { projection: { _id: 1 } }),
      this.sessions.findById(principal.sessionId).select('adminMfaAt').lean(),
    ]);
    const at = session?.adminMfaAt ? +session.adminMfaAt : 0, now = this.now();
    const state: AdminMfaState = !record ? 'setup-required' : at && now - at < ADMIN_MFA_SESSION_MS ? 'verified' : 'required';
    return { state, freshUntil: state === 'verified' && now - at < ADMIN_MFA_STEP_UP_MS ? new Date(at + ADMIN_MFA_STEP_UP_MS).toISOString() : null };
  }

  /** Guard check. Throws 403 with a code the admin UI acts on; never 401 (that would trigger a refresh loop). */
  async assert(principal: Principal, write: boolean) {
    const { state, freshUntil } = await this.status(principal);
    if (state === 'setup-required') throw new ForbiddenException({ code: 'MFA_SETUP_REQUIRED' });
    if (state === 'required') throw new ForbiddenException({ code: 'MFA_REQUIRED' });
    if (write && !freshUntil) throw new ForbiddenException({ code: 'MFA_STEP_UP_REQUIRED' });
  }

  /**
   * Starts (or restarts) enrollment. Only possible while no factor is enabled: an attacker holding
   * an admin password cannot replace an existing factor from the web; resets are server-side only.
   */
  async setup(principal: Principal) {
    const user = await this.users.findById(principal.userId).select('normalizedEmail').lean();
    if (!user) throw new ForbiddenException({ code: 'ROLE_FORBIDDEN' });
    const secret = newTotpSecret(), now = new Date(this.now());
    const result = await this.records.updateOne({ _id: principal.userId, state: { $ne: 'enabled' } }, {
      $set: { state: 'pending', secret: this.seal(secret), lastStep: 0, failures: 0, createdAt: now, pendingExpiresAt: new Date(+now + ADMIN_MFA_PENDING_MS) },
      $unset: { lockedUntil: '', enabledAt: '' },
    } as mongo.UpdateFilter<AdminMfaRecord>, { upsert: true }).catch(error => {
      if ((error as { code?: number })?.code === 11000) return null; // enabled record exists
      throw new ServiceUnavailableException({ code: 'MFA_STORE_UNAVAILABLE' });
    });
    if (!result) throw new ConflictException({ code: 'MFA_ALREADY_ENABLED' });
    return { secret, otpauthUri: otpauthUri(secret, user.normalizedEmail), expiresInSeconds: ADMIN_MFA_PENDING_MS / 1000 };
  }

  /** Confirms the pending secret with a first code; enables it, unlocks this session and audits. */
  async enable(principal: Principal, code: string) {
    const record = await this.records.findOne({ _id: principal.userId });
    if (record?.state === 'enabled') throw new ConflictException({ code: 'MFA_ALREADY_ENABLED' });
    if (!record?.pendingExpiresAt || +record.pendingExpiresAt <= this.now()) throw new ConflictException({ code: 'MFA_SETUP_EXPIRED' });
    const step = await this.check(record, code);
    await this.connection.transaction(async session => {
      const changed = await this.records.updateOne({ _id: principal.userId, state: 'pending', secret: record.secret }, {
        $set: { state: 'enabled', lastStep: step, failures: 0, enabledAt: new Date(this.now()) }, $unset: { pendingExpiresAt: '', lockedUntil: '' },
      } as mongo.UpdateFilter<AdminMfaRecord>, { session });
      if (!changed.modifiedCount) throw new ConflictException({ code: 'MFA_SETUP_EXPIRED' });
      await this.stamp(principal, session);
      await this.audit.record({ actorId: principal.userId, action: 'mfa.enable', target: principal.userId, before: { mfa: 'none' }, after: { mfa: 'totp' },
        reason: 'Admin tự đăng ký TOTP' }, session);
    });
    return this.status(principal);
  }

  /** Unlocks (or re-fresh, for step-up) the current session with a code from the enabled factor. */
  async verify(principal: Principal, code: string) {
    const record = await this.records.findOne({ _id: principal.userId, state: 'enabled' });
    if (!record) throw new ForbiddenException({ code: 'MFA_SETUP_REQUIRED' });
    const step = await this.check(record, code);
    // Atomic replay guard: two requests with the same code cannot both pass.
    const accepted = await this.records.updateOne({ _id: principal.userId, state: 'enabled', lastStep: { $lt: step } },
      { $set: { lastStep: step, failures: 0 }, $unset: { lockedUntil: '' } });
    if (!accepted.modifiedCount) return this.fail(record, 'MFA_CODE_REUSED');
    const stamped = await this.stamp(principal);
    if (!stamped) throw new ForbiddenException({ code: 'SESSION_INVALID' });
    return this.status(principal);
  }

  private async check(record: AdminMfaRecord, code: unknown): Promise<number> {
    if (record.lockedUntil && +record.lockedUntil > this.now())
      throw new HttpException({ code: 'MFA_LOCKED', retryAt: record.lockedUntil.toISOString() }, HttpStatus.TOO_MANY_REQUESTS);
    const value = typeof code === 'string' ? code.replace(/\s/g, '') : '';
    let secret: string;
    try { secret = this.open(record.secret); } catch { throw new ServiceUnavailableException({ code: 'MFA_SECRET_UNREADABLE' }); }
    const step = matchTotp(secret, value, this.now());
    if (step === null || step <= record.lastStep) return this.fail(record, step === null ? 'MFA_CODE_INVALID' : 'MFA_CODE_REUSED');
    return step;
  }

  /** Counts a failure; the fifth in a row locks verification for 15 minutes and is audited. */
  private async fail(record: AdminMfaRecord, code: string): Promise<never> {
    const after = await this.records.findOneAndUpdate({ _id: record._id }, { $inc: { failures: 1 } }, { returnDocument: 'after' });
    if (after && after.failures >= ADMIN_MFA_MAX_FAILURES) {
      const lockedUntil = new Date(this.now() + ADMIN_MFA_LOCK_MS);
      await this.connection.transaction(async session => {
        await this.records.updateOne({ _id: record._id }, { $set: { lockedUntil, failures: 0 } }, { session });
        await this.audit.record({ actorId: record._id, action: 'mfa.lock', target: record._id, before: { failures: after.failures },
          after: { lockedUntil: lockedUntil.toISOString() }, reason: `${ADMIN_MFA_MAX_FAILURES} mã sai liên tiếp` }, session);
      }).catch(() => undefined);
      throw new HttpException({ code: 'MFA_LOCKED', retryAt: lockedUntil.toISOString() }, HttpStatus.TOO_MANY_REQUESTS);
    }
    throw new ForbiddenException({ code });
  }

  private async stamp(principal: Principal, session?: mongo.ClientSession) {
    const result = await this.sessions.updateOne({ _id: principal.sessionId, userId: principal.userId, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
      { $set: { adminMfaAt: new Date(this.now()) } }, session ? { session } : {});
    return result.modifiedCount > 0 || result.matchedCount > 0;
  }

  private seal(secret: string) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
  }
  private open(sealed: string) {
    const [version, iv, tag, data] = sealed.split('.');
    if (version !== 'v1' || !iv || !tag || !data) throw new Error('sealed secret format');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  }
}
