import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class OAuthGrant {
  @Prop({ required: true, select: false }) codeHash!: string;
  @Prop({ required: true }) challenge!: string;
  @Prop({ enum: ['login', 'link', 'reauth', 'proof'], required: true }) purpose!: string;
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true }) authVersion!: number;
  @Prop({ select: false }) subject?: string;
  @Prop({ select: false }) email?: string;
  @Prop() consumedAt?: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const OAuthGrantSchema = SchemaFactory.createForClass(OAuthGrant);
OAuthGrantSchema.index({ codeHash: 1 }, { unique: true });
OAuthGrantSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
