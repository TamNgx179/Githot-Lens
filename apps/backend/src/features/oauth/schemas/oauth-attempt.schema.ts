import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class OAuthAttempt {
  @Prop({ required: true, select: false }) stateHash!: string;
  @Prop({ required: true, select: false }) nonceHash!: string;
  @Prop({ required: true }) challenge!: string;
  @Prop({ enum: ['login', 'link', 'reauth'], required: true }) purpose!: string;
  @Prop({ index: true }) userId?: string;
  @Prop() authVersion?: number;
  @Prop() consumedAt?: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const OAuthAttemptSchema = SchemaFactory.createForClass(OAuthAttempt);
OAuthAttemptSchema.index({ stateHash: 1 }, { unique: true });
OAuthAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
