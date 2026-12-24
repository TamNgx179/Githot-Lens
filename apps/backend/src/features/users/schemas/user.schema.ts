import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Role } from '../../rbac/enums/role.enum.js';
@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, lowercase: true, trim: true }) normalizedEmail!: string;
  @Prop({ select: false }) passwordHash?: string;
  @Prop({ default: false }) emailVerified!: boolean;
  @Prop({ enum: ['pending', 'active', 'disabled', 'deleting'], default: 'pending' }) status!: string;
  @Prop({ type: [String], enum: Object.values(Role), default: [Role.User] }) roles!: Role[];
  @Prop({ default: 0 }) authVersion!: number;
  @Prop({ default: 0, select: false }) cloudAdmissionRevision!: number;
  @Prop({ default: '', maxlength: 80 }) displayName!: string;
  @Prop({ default: '', maxlength: 24 }) phone!: string;
  @Prop({ default: '', maxlength: 240 }) address!: string;
  @Prop({ default: '' }) avatar!: string;
  @Prop({ default: false }) pushEnabled!: boolean;
  @Prop({ type: [{ installationId: String, token: String, sessionId: String, updatedAt: Date, language: String }], default: [], select: false }) pushDevices!: { installationId: string; token: string; sessionId: string; updatedAt: Date; language?: 'en' | 'vi' }[];
}
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ normalizedEmail: 1 }, { unique: true });
UserSchema.index({ 'pushDevices.token': 1 }, { unique: true, partialFilterExpression: { 'pushDevices.token': { $exists: true } } });
