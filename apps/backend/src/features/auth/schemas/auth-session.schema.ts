import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class AuthSession {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ enum: ['mobile', 'web'], required: true }) client!: 'mobile' | 'web';
  @Prop({ required: true }) authVersion!: number;
  @Prop({ required: true, select: false }) refreshHash!: string;
  @Prop({ required: true }) familyId!: string;
  @Prop({ type: [String], select: false, default: [] }) usedHashes!: string[];
  @Prop({ default: 0 }) version!: number;
  @Prop() revokedAt?: Date;
  /** Admin TOTP verified for this session (platform-admin/mfa). Revoking the session drops it. */
  @Prop() adminMfaAt?: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const AuthSessionSchema = SchemaFactory.createForClass(AuthSession);
AuthSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
