import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class EmailVerification {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true, select: false }) tokenHash!: string;
  @Prop({ required: true, select: false }) pendingPasswordHash!: string;
  @Prop() consumedAt?: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const EmailVerificationSchema = SchemaFactory.createForClass(EmailVerification);
EmailVerificationSchema.index({ tokenHash: 1 }, { unique: true });
EmailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Kiểm expiry/consume trực tiếp; TTL chỉ dọn dữ liệu.
