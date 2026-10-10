import { BadRequestException, Injectable } from '@nestjs/common';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import sharp from 'sharp';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { User } from './schemas/user.schema.js';
import { OAuthIdentity } from '../oauth/schemas/oauth-identity.schema.js';
import { SessionService, denied } from '../auth/security/session.service.js';
@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly users: Model<User>, private readonly sessions: SessionService,
    @InjectModel(OAuthIdentity.name) private readonly identities: Model<OAuthIdentity>) {}
  async me(userId: string) {
    const user = await this.users.findOne({ _id: userId, status: 'active' }).select('+passwordHash');
    if (!user) throw denied();
    const hasGoogleIdentity = Boolean(await this.identities.exists({ userId, provider: 'google' }));
    return { ...this.sessions.profile(user), hasPassword: Boolean(user.passwordHash), canChangePassword: Boolean(user.passwordHash) && !hasGoogleIdentity };
  }
  async update(userId: string, dto: UpdateProfileDto) {
    if (dto.avatar) {
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dto.avatar);
      const bytes = match ? Buffer.from(match[1], 'base64') : null;
      if (!bytes || bytes.length > 128 * 1024 || bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217 || bytes.toString('base64') !== match![1]) {
        throw new BadRequestException({ code: 'AVATAR_INVALID' });
      }
      try {
        const image = sharp(bytes, { limitInputPixels: 256 * 256 });
        const metadata = await image.metadata();
        if (metadata.format !== 'jpeg' || !metadata.width || !metadata.height || metadata.width > 256 || metadata.height > 256) throw new Error('AVATAR_INVALID');
        // Re-encode to strip EXIF/GPS metadata and reject malformed content.
        dto.avatar = 'data:image/jpeg;base64,' + (await image.rotate().jpeg({ quality: 75 }).toBuffer()).toString('base64');
      } catch { throw new BadRequestException({ code: 'AVATAR_INVALID' }); }
    }
    const fields = { ...dto };
    for (const key of ['displayName', 'phone', 'address'] as const) if (fields[key] !== undefined) fields[key] = fields[key]!.trim();
    const result = await this.users.updateOne({ _id: userId, status: 'active' }, { $set: fields });
    if (!result.matchedCount) throw denied();
    return this.me(userId);
  }
}
