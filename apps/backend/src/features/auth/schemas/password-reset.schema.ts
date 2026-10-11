import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class PasswordReset {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true, select: false }) tokenHash!: string;
  @Prop() consumedAt?: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const PasswordResetSchema = SchemaFactory.createForClass(PasswordReset);
PasswordResetSchema.index({ tokenHash: 1 }, { unique: true });
PasswordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Service phải kiểm expiresAt/consumedAt trực tiếp; TTL không là authorization.
