import { ConflictException, Injectable, UnauthorizedException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { User } from '../users/schemas/user.schema.js';
import { PasswordReset } from './schemas/password-reset.schema.js';
import { EmailVerification } from './schemas/email-verification.schema.js';
import { AuthSession } from './schemas/auth-session.schema.js';
import { OAuthIdentity } from '../oauth/schemas/oauth-identity.schema.js';
import { OAuthGrant } from '../oauth/schemas/oauth-grant.schema.js';
import { OAuthAttempt } from '../oauth/schemas/oauth-attempt.schema.js';
import { GoogleOAuthService } from '../oauth/services/google-oauth.service.js';
import { MailService } from '../mail/mail.service.js';
import { hashPassword, verifyPassword } from './security/password.js';
import { SessionService, ClientKind, Principal, opaqueToken, tokenHash } from './security/session.service.js';
import { LoginDto, RegisterDto, ResetPasswordDto, ChangePasswordDto, DeleteAccountDto } from './dto/auth.dto.js';
import { AccountCleanupService } from '../account-cleanup/account-cleanup.service.js';

const accepted = { accepted: true, message: 'Nếu tài khoản phù hợp, email hướng dẫn sẽ được gửi.' };
const invalidLink = () => new BadRequestException({ code: 'LINK_INVALID', message: 'Liên kết không hợp lệ, đã dùng hoặc hết hạn.' });
import { removeZaloData } from '../zalo-bot/zalo-bot.store.js';
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(@InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(PasswordReset.name) private readonly resets: Model<PasswordReset>,
    @InjectModel(EmailVerification.name) private readonly verifications: Model<EmailVerification>,
    @InjectModel(AuthSession.name) private readonly sessions: Model<AuthSession>,
    @InjectModel(OAuthIdentity.name) private readonly identities: Model<OAuthIdentity>,
    @InjectModel(OAuthGrant.name) private readonly grants: Model<OAuthGrant>,
    @InjectModel(OAuthAttempt.name) private readonly attempts: Model<OAuthAttempt>,
    @InjectConnection() private readonly connection: Connection,
    private readonly sessionService: SessionService, private readonly google: GoogleOAuthService, private readonly mail: MailService,
    private readonly cleanup: AccountCleanupService) {}
  private normalize(email: string) { return email.toLowerCase().trim(); }
  async register(dto: RegisterDto, client: ClientKind) {
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.connection.transaction(async transaction => {
        const [user] = await this.users.create([{ normalizedEmail: this.normalize(dto.email), passwordHash,
          status: 'active', emailVerified: false }], { session: transaction });
        return this.sessionService.issue(String(user._id), client, user.authVersion, transaction);
      });
    } catch (error: any) {
      if (error.code === 11000) throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'Tài khoản đã tồn tại. Hãy đăng nhập hoặc khôi phục mật khẩu.' });
      throw error;
    }
  }
  async resendVerification(email: string) {
    const user = await this.users.findOne({ normalizedEmail: this.normalize(email), status: 'pending' }).select('+passwordHash');
    if (user) {
      const latest = await this.verifications.findOne({ userId: String(user._id), consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).select('+pendingPasswordHash');
      await this.issueVerification(user, latest?.pendingPasswordHash || user.passwordHash!);
    }
    return accepted;
  }
  private async issueVerification(user: any, pendingPasswordHash: string) {
    const token = opaqueToken();
    // Token gắn với password của lần register, tránh pre-registration takeover.
    await this.verifications.create({ userId: String(user._id), tokenHash: tokenHash(token), pendingPasswordHash, expiresAt: new Date(Date.now() + 24 * 3600000) });
    await this.sendMail(user.normalizedEmail, 'verify-email', token);
  }
  async verifyEmail(token: string) {
    await this.connection.transaction(async transaction => {
      const record = await this.verifications.findOneAndUpdate({ tokenHash: tokenHash(token), consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
        { $set: { consumedAt: new Date() } }, { returnDocument: 'after', session: transaction }).select('+pendingPasswordHash');
      if (!record) throw invalidLink();
      const user = await this.users.findOneAndUpdate({ _id: record.userId, status: 'pending' }, { $set: { status: 'active', emailVerified: true, passwordHash: record.pendingPasswordHash } }, { session: transaction });
      if (!user) throw invalidLink();
      await this.verifications.updateMany({ userId: record.userId }, { $set: { consumedAt: new Date() } }, { session: transaction });
    });
    return { ok: true };
  }
  async login(dto: LoginDto, client: ClientKind) {
    const user = await this.users.findOne({ normalizedEmail: this.normalize(dto.email) }).select('+passwordHash');
    // Argon2 dummy path giảm khác biệt timing giữa email có/không tồn tại.
    const valid = user?.passwordHash ? await verifyPassword(user.passwordHash, dto.password) : (await hashPassword(dto.password), false);
    if (!user || !valid || user.status !== 'active') throw new UnauthorizedException({ code: 'LOGIN_INVALID', message: 'Không thể đăng nhập bằng thông tin này.' });
    return this.sessionService.issue(String(user._id), client, user.authVersion);
  }
  async googleLogin(idToken: string, client: ClientKind) {
    const identity = await this.google.verifyIdentity(idToken);
    const user = await this.resolveGoogle(identity);
    return this.sessionService.issue(String(user._id), client, user.authVersion);
  }
  async resolveGoogle(identity: { subject: string; email: string; displayName?: string }) {
    const displayName = Array.from(identity.displayName?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() ?? '')
      .reduce((name, character) => name.length + character.length <= 80 ? name + character : name, '');
    let user: any;
    try {
      await this.connection.transaction(async transaction => {
        const existing = await this.identities.findOne({ provider: 'google', subject: identity.subject }).session(transaction);
        if (existing) { user = await this.users.findById(existing.userId).session(transaction); return; }
        if (await this.users.exists({ normalizedEmail: identity.email }).session(transaction)) throw new ConflictException({ code: 'ACCOUNT_LINK_REQUIRED', message: 'Không tự ghép tài khoản trùng email. Hãy đăng nhập bằng phương thức đã đăng ký.' });
        [user] = await this.users.create([{ normalizedEmail: identity.email, status: 'active', emailVerified: true, displayName }], { session: transaction });
        await this.identities.create([{ userId: String(user._id), provider: 'google', subject: identity.subject }], { session: transaction });
      });
    } catch (error: any) {
      if (error.code !== 11000) throw error;
      const existing = await this.identities.findOne({ provider: 'google', subject: identity.subject });
      if (!existing) throw new ConflictException({ code: 'ACCOUNT_LINK_REQUIRED' });
      user = await this.users.findById(existing.userId);
    }
    if (!user || user.status !== 'active' || !user.emailVerified) throw new UnauthorizedException();
    if (displayName && !user.displayName) {
      // Backfill Google accounts created before name support without overwriting a concurrent profile edit.
      await this.users.updateOne({ _id: user._id, status: 'active', $or: [{ displayName: '' }, { displayName: { $exists: false } }] },
        { $set: { displayName } });
    }
    return user;
  }
  async googleForAccount(identity: { subject: string; email: string }, principal: Principal, purpose: 'link' | 'reauth', commit = true) {
    try { await this.connection.transaction(async transaction => {
      const user = await this.users.findOneAndUpdate({ _id: principal.userId, authVersion: principal.authVersion, status: 'active' },
        { $inc: { authVersion: 0 } }, { session: transaction });
      if (!user) throw new UnauthorizedException({ code: 'SESSION_INVALID' });
      const existing = await this.identities.findOne({ provider: 'google', subject: identity.subject }).session(transaction);
      if (purpose === 'reauth') {
        if (!existing || existing.userId !== principal.userId) throw new UnauthorizedException({ code: 'GOOGLE_IDENTITY_MISMATCH' });
      } else {
        if (identity.email !== user.normalizedEmail || (existing && existing.userId !== principal.userId)) throw new ConflictException({ code: 'ACCOUNT_LINK_CONFLICT' });
        const other = await this.identities.findOne({ userId: principal.userId, provider: 'google' }).session(transaction);
        if (other && other.subject !== identity.subject) throw new ConflictException({ code: 'ACCOUNT_LINK_CONFLICT' });
        if (!existing && commit) await this.identities.create([{ userId: principal.userId, provider: 'google', subject: identity.subject }], { session: transaction });
        if (commit) await this.users.updateOne({ _id: principal.userId }, { $set: { emailVerified: true } }, { session: transaction });
      }
    }); } catch (error: any) {
      if (error.code === 11000) throw new ConflictException({ code: 'ACCOUNT_LINK_CONFLICT' });
      throw error;
    }
    return this.users.findById(principal.userId);
  }
  async forgotPassword(email: string) {
    const user = await this.users.findOne({ normalizedEmail: this.normalize(email), status: 'active' }).select('+passwordHash');
    if (user?.passwordHash) {
      const token = opaqueToken();
      let created = false;
      await this.connection.transaction(async transaction => {
        created = false;
        const current = await this.users.findOneAndUpdate({ _id: user._id, status: 'active', authVersion: user.authVersion }, { $inc: { authVersion: 0 } }, { session: transaction });
        if (!current) return;
        await this.resets.create([{ userId: String(user._id), tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 15 * 60000) }], { session: transaction });
        created = true;
      });
      if (created) await this.sendMail(user.normalizedEmail, 'reset-password', token);
    }
    return accepted;
  }
  private async sendMail(email: string, purpose: 'verify-email' | 'reset-password', token: string) {
    try { await this.mail.sendToken(email, purpose, token); }
    catch { this.logger.warn('AUTH_EMAIL_DELIVERY_FAILED: cần kiểm SMTP; không log email/token.'); }
    // Cùng response cho account có/không tồn tại kể cả SMTP lỗi; accepted không khẳng định delivered.
  }
  async resetPassword(dto: ResetPasswordDto) {
    const passwordHash = await hashPassword(dto.newPassword);
    await this.connection.transaction(async transaction => {
      const record = await this.resets.findOneAndUpdate({ tokenHash: tokenHash(dto.token), consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
        { $set: { consumedAt: new Date() } }, { returnDocument: 'after', session: transaction });
      if (!record) throw invalidLink();
      const result = await this.users.updateOne({ _id: record.userId, status: 'active' }, { $set: { passwordHash }, $inc: { authVersion: 1 } }, { session: transaction });
      if (!result.matchedCount) throw invalidLink();
      await this.revokeCredentials(record.userId, transaction);
    });
    return { ok: true };
  }
  private async revokeCredentials(userId: string, transaction: any) {
    await this.sessions.updateMany({ userId }, { $set: { revokedAt: new Date() } }, { session: transaction });
    await this.resets.updateMany({ userId }, { $set: { consumedAt: new Date() } }, { session: transaction });
  }
  async changePassword(principal: Principal, dto: ChangePasswordDto) {
    if (await this.identities.exists({ userId: principal.userId, provider: 'google' })) throw new ForbiddenException({ code: 'GOOGLE_PASSWORD_UNSUPPORTED' });
    const user = await this.users.findById(principal.userId).select('+passwordHash');
    if (!user || Number(Boolean(dto.currentPassword)) + Number(Boolean(dto.reauthToken)) !== 1) throw new BadRequestException({ code: 'REAUTH_REQUIRED' });
    if (dto.currentPassword && (!user.passwordHash || !await verifyPassword(user.passwordHash, dto.currentPassword))) throw new UnauthorizedException({ code: 'PASSWORD_INVALID' });
    const passwordHash = await hashPassword(dto.newPassword);
    await this.connection.transaction(async transaction => {
      if (dto.reauthToken) await this.consumeProof(principal, dto.reauthToken, transaction);
      const result = await this.users.updateOne({ _id: principal.userId, passwordHash: user.passwordHash, authVersion: principal.authVersion, status: 'active' },
        { $set: { passwordHash }, $inc: { authVersion: 1 } }, { session: transaction });
      if (!result.matchedCount) throw new UnauthorizedException({ code: 'SESSION_INVALID' });
      await this.revokeCredentials(principal.userId, transaction);
    });
    return { ok: true };
  }
  async deleteAccount(principal: Principal, dto: DeleteAccountDto) {
    let cleanup: { id: string; state: 'pending' } | undefined;
    const proofCount = [dto.currentPassword, dto.reauthToken].filter(Boolean).length;
    if (proofCount > 1) throw new BadRequestException({ code: 'REAUTH_REQUIRED' });
    const user = await this.users.findById(principal.userId).select('+passwordHash');
    if (!user) throw new UnauthorizedException();
    // Every account may delete with its authenticated Lens session after UI confirmation.
    // Explicit legacy proofs remain validated, never silently accepted when invalid.
    if (dto.currentPassword) {
      if (!user.passwordHash || !await verifyPassword(user.passwordHash, dto.currentPassword)) throw new UnauthorizedException({ code: 'PASSWORD_INVALID' });
    }
    await this.connection.transaction(async transaction => {
      const session = await this.sessions.exists({ _id: principal.sessionId, userId: principal.userId,
        authVersion: principal.authVersion, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).session(transaction);
      if (!session) throw new UnauthorizedException({ code: 'SESSION_INVALID' });
      if (dto.reauthToken) await this.consumeProof(principal, dto.reauthToken, transaction);
      // Snapshot encrypted cleanup material before deleting the active connection/watch records.
      // No external calls in this retryable transaction.
      cleanup = await this.cleanup.enqueue(principal.userId, transaction);
      const result = await this.users.deleteOne({ _id: principal.userId, status: 'active', authVersion: principal.authVersion }, { session: transaction });
      if (!result.deletedCount) throw new UnauthorizedException({ code: 'SESSION_INVALID' });
      await this.sessions.deleteMany({ userId: principal.userId }, { session: transaction });
      await this.resets.deleteMany({ userId: principal.userId }, { session: transaction });
      await this.verifications.deleteMany({ userId: principal.userId }, { session: transaction });
      await this.identities.deleteMany({ userId: principal.userId }, { session: transaction });
      await this.grants.deleteMany({ userId: principal.userId }, { session: transaction });
      await this.attempts.deleteMany({ userId: principal.userId }, { session: transaction });
      // Same transaction fences Calendar work and removes Lens-side data, never provider events.
      await this.connection.collection('document_jobs').updateMany({ ownerId: principal.userId, state: { $ne: 'deleted' } }, {
        $set: { state: 'deletion_pending', outbox: false, cleanupPending: true }, $inc: { generation: 1, stateVersion: 1 }, $unset: { result: '', checksum: '', purgeAt: '' } }, { session: transaction });
      await this.connection.collection('rag_indexes').deleteMany({ ownerId: principal.userId }, { session: transaction });
      // AI reports and job-ready push outbox are owner data too (Phát, week 4).
      await this.connection.collection('ai_reports').deleteMany({ ownerId: principal.userId }, { session: transaction });
      await this.connection.collection('document_job_completions').deleteMany({ ownerId: principal.userId }, { session: transaction });
      // Admin TOTP secret (Phát, week 6). Audit rows stay: metadata only, 400-day retention.
      await this.connection.collection('admin_mfa').deleteOne({ _id: principal.userId } as never, { session: transaction });
      await removeZaloData(this.connection, principal.userId, transaction);
      await this.connection.collection('calendar_connections').deleteMany({ userId: principal.userId }, { session: transaction });
      await this.connection.collection('calendar_jobs').deleteMany({ userId: principal.userId }, { session: transaction });
      await this.connection.collection('calendar_cache').deleteMany({ userId: principal.userId }, { session: transaction });
      await this.connection.collection('calendar_attempts').deleteMany({ userId: principal.userId }, { session: transaction });
      await this.connection.collection('calendar_channels').deleteMany({ userId: principal.userId }, { session: transaction });
    });
    return { ok: true, deletedScope: 'current-auth-and-calendar-data', cleanup };
  }
  private async consumeProof(principal: Principal, token: string, transaction: any) {
    const proof = await this.grants.findOneAndUpdate({ codeHash: tokenHash(token), purpose: 'proof', userId: principal.userId,
      authVersion: principal.authVersion, consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
      { $set: { consumedAt: new Date() } }, { session: transaction });
    if (!proof) throw new UnauthorizedException({ code: 'REAUTH_REQUIRED' });
  }
}
