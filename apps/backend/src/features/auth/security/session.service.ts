import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';
import type { Connection, Model, ClientSession } from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { User } from '../../users/schemas/user.schema.js';
import { AuthSession } from '../schemas/auth-session.schema.js';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import { Role } from '../../rbac/enums/role.enum.js';

export type ClientKind = 'mobile' | 'web';
export interface Principal { userId: string; sessionId: string; roles: Role[]; authVersion: number }
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const opaqueToken = () => randomBytes(32).toString('base64url');
export const denied = () => new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
@Injectable()
export class SessionService {
  constructor(@InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(AuthSession.name) private readonly sessions: Model<AuthSession>,
    @InjectConnection() private readonly connection: Connection,
    private readonly jwt: JwtService, private readonly config: Configuration) {}
  profile(user: any) { return { id: String(user._id), email: user.normalizedEmail, roles: user.roles, emailVerified: user.emailVerified, displayName: user.displayName || '', phone: user.phone || '', address: user.address || '', avatar: user.avatar || '', pushEnabled: Boolean(user.pushEnabled) }; }
  private async response(user: any, sessionId: string, refreshToken: string) {
    return {
      accessToken: await this.jwt.signAsync({ sub: String(user._id), sid: sessionId, av: user.authVersion, typ: 'access' }),
      expiresIn: this.config.accessSeconds, refreshToken, user: this.profile(user),
    };
  }
  async issue(userId: string, client: ClientKind, expectedVersion: number, parentTransaction?: ClientSession) {
    const id = new Types.ObjectId(), refreshToken = String(id) + '.' + opaqueToken();
    let user: any;
    const createSession = async (transaction: ClientSession) => {
      // Write fence tránh login dùng password cũ racing với reset/change/revoke.
      user = await this.users.findOneAndUpdate({ _id: userId, status: 'active', authVersion: expectedVersion },
        { $inc: { authVersion: 0 } }, { returnDocument: 'after', session: transaction });
      if (!user) throw denied();
      await this.sessions.create([{ _id: id, userId, client, authVersion: user.authVersion, refreshHash: tokenHash(refreshToken),
        familyId: String(id), expiresAt: new Date(Date.now() + this.config.refreshSeconds * 1000) }], { session: transaction });
    };
    if (parentTransaction) await createSession(parentTransaction);
    else await this.connection.transaction(createSession);
    return this.response(user, String(id), refreshToken);
  }
  private parse(token: string) {
    if (!/^[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/.test(token)) throw denied();
    return token.split('.')[0];
  }
  async refresh(token: string, client: ClientKind) {
    const id = this.parse(token), hashValue = tokenHash(token), next = id + '.' + opaqueToken();
    const session = await this.sessions.findOneAndUpdate({
      _id: id, client, refreshHash: hashValue, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() }, version: { $lt: 2000 },
    }, { $set: { refreshHash: tokenHash(next) }, $push: { usedHashes: hashValue }, $inc: { version: 1 } }, { returnDocument: 'after' });
    if (!session) {
      // Chỉ revoke khi chứng minh token đã được dùng; đoán sessionId không được gây logout.
      await this.sessions.updateOne({ _id: id, client, usedHashes: hashValue }, { $set: { revokedAt: new Date() } });
      throw denied();
    }
    const user = await this.users.findOne({ _id: session.userId, status: 'active', authVersion: session.authVersion });
    if (!user) {
      await this.sessions.updateOne({ _id: id }, { $set: { revokedAt: new Date() } });
      throw denied();
    }
    return this.response(user, id, next);
  }
  async authenticate(token: string): Promise<Principal> {
    let payload: any;
    try { payload = await this.jwt.verifyAsync(token); } catch { throw denied(); }
    if (payload.typ !== 'access' || !Types.ObjectId.isValid(payload.sub || '') || !Types.ObjectId.isValid(payload.sid || '')) throw denied();
    const [user, session] = await Promise.all([
      this.users.findOne({ _id: payload.sub, authVersion: payload.av, status: 'active' }).select('_id roles authVersion').lean(),
      this.sessions.exists({ _id: payload.sid, userId: payload.sub, authVersion: payload.av, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
    ]);
    if (!user || !session) throw denied();
    return { userId: payload.sub, sessionId: payload.sid, roles: user.roles, authVersion: user.authVersion };
  }
  async logout(token: string, client: ClientKind) {
    const id = this.parse(token), value = tokenHash(token);
    const revoked = await this.sessions.updateOne({ _id: id, client, $or: [{ refreshHash: value }, { usedHashes: value }] }, { $set: { revokedAt: new Date() } });
    // Signed out: this session's device must stop receiving pushes now, not only when the next send notices.
    if (revoked.matchedCount) await this.users.updateOne({ 'pushDevices.sessionId': id }, { $pull: { pushDevices: { sessionId: id } } }).catch(() => undefined);
    return { ok: true };
  }
  async logoutAll(principal: Principal) {
    await this.connection.transaction(async transaction => {
      await this.users.updateOne({ _id: principal.userId }, { $inc: { authVersion: 1 }, $set: { pushDevices: [] } }, { session: transaction });
      await this.sessions.updateMany({ userId: principal.userId }, { $set: { revokedAt: new Date() } }, { session: transaction });
    });
    return { ok: true };
  }
}
