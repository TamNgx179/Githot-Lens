import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { User } from './schemas/user.schema.js';
import { SessionService, denied } from '../auth/security/session.service.js';
@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly users: Model<User>, private readonly sessions: SessionService) {}
  async me(userId: string) {
    const user = await this.users.findOne({ _id: userId, status: 'active' }).select('+passwordHash');
    if (!user) throw denied();
    return { ...this.sessions.profile(user), hasPassword: Boolean(user.passwordHash) };
  }
}
