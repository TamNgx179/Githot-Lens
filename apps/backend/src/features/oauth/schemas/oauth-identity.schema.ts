import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
@Schema({ timestamps: true })
export class OAuthIdentity {
  @Prop({ required: true }) userId!: string;
  @Prop({ enum: ['google'], required: true }) provider!: string;
  @Prop({ required: true }) subject!: string;
}
export const OAuthIdentitySchema = SchemaFactory.createForClass(OAuthIdentity);
OAuthIdentitySchema.index({ provider: 1, subject: 1 }, { unique: true });
OAuthIdentitySchema.index({ userId: 1, provider: 1 }, { unique: true });
