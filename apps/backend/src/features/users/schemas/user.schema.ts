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
}
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ normalizedEmail: 1 }, { unique: true });
