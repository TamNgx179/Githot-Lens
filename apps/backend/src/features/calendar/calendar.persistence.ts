import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Schema } from 'mongoose';

export interface CalendarConnection {
  userId: string; generation: number; status: string; credentials?: string; quotaIdentity?: string;
  calendarId?: string; calendarName?: string; accountEmail?: string; timezone?: string;
  syncToken?: string; syncRevision?: string; viewRevision?: string;
  viewWindow?: { startDate: string; endDate: string; timezone?: string }; viewManual?: { startDate: string; endDate: string; timezone?: string }; watchDueAt?: Date;
  lastSeenAt?: Date; syncLastSyncedAt?: Date; viewLastSyncedAt?: Date;
  nextSyncAt?: Date; cooldownUntil?: Date; lease?: string; leaseUntil?: Date;
  lastSyncedAt?: Date; pauseUntil?: Date; error?: string; updatedAt?: Date; viewHintAt?: Date;
}
export interface CalendarJob {
  _id: string; userId: string; generation: number; calendarId: string;
  kind: 'sync' | 'view' | 'create' | 'edit' | 'delete' | 'watch' | 'disconnect-cleanup'; state: string;
  payload?: Record<string, any>; payloadHash?: string; eventId?: string;
  etag?: string; result?: Record<string, any>; error?: string;
  pageToken?: string; baseSyncToken?: string; snapshot: string;
  retries: number; runCount: number; dueAt: Date; deadline: Date;
  lease?: string; leaseUntil?: Date; unknown?: boolean; createdAt?: Date;
}
export interface CalendarCache {
  userId: string; generation: number; calendarId: string; kind: string;
  snapshot: string; eventId: string; data: Record<string, any>; expiresAt: Date;
}
export interface CalendarAttempt { _id: string; userId: string; sessionId: string; expiresAt: Date; consumed?: boolean }
export interface CalendarChannel { _id: string; userId: string; generation: number; calendarId: string; tokenHash: string; resourceId?: string; expiresAt: Date; active: boolean }
const connection = new Schema<CalendarConnection>({
  userId: { type: String, required: true }, generation: { type: Number, default: 0 },
  status: { type: String, default: 'disconnected' }, credentials: { type: String, select: false },
  quotaIdentity: String,
  calendarId: String, calendarName: String, accountEmail: String, timezone: String, syncToken: { type: String, select: false },
  syncRevision: String, viewRevision: String, nextSyncAt: Date, cooldownUntil: Date,
  viewWindow: Schema.Types.Mixed, viewManual: Schema.Types.Mixed, watchDueAt: Date, viewHintAt: Date,
  lastSeenAt: Date, syncLastSyncedAt: Date, viewLastSyncedAt: Date,
  lease: String, leaseUntil: Date, lastSyncedAt: Date, pauseUntil: Date, error: String,
}, { timestamps: true, collection: 'calendar_connections' });
connection.index({ userId: 1 }, { unique: true });
connection.index({ status: 1, nextSyncAt: 1 });
connection.index({ status: 1, watchDueAt: 1 });
connection.index({ lastSeenAt: 1 });
const job = new Schema<CalendarJob>({
  _id: String, userId: { type: String, required: true }, generation: Number, calendarId: String,
  kind: String, state: { type: String, default: 'pending' }, payload: { type: Schema.Types.Mixed, select: false },
  payloadHash: String, eventId: String, etag: String, result: Schema.Types.Mixed, error: String,
  pageToken: { type: String, select: false }, baseSyncToken: { type: String, select: false },
  snapshot: String, retries: { type: Number, default: 0 }, runCount: { type: Number, default: 0 },
  dueAt: Date, deadline: Date, lease: String, leaseUntil: Date, unknown: Boolean,
}, { timestamps: true, collection: 'calendar_jobs' });
job.index({ state: 1, dueAt: 1 }); job.index({ userId: 1, generation: 1, kind: 1 });
job.index({ userId: 1, generation: 1, kind: 1, createdAt: -1 });
job.index({ state: 1, leaseUntil: 1 });
job.index({ deadline: 1 }, { expireAfterSeconds: 7 * 86400 });
job.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });
const cache = new Schema<CalendarCache>({
  userId: String, generation: Number, calendarId: String, kind: String, snapshot: String,
  eventId: String, data: Schema.Types.Mixed, expiresAt: Date,
}, { collection: 'calendar_cache' });
cache.index({ userId: 1, generation: 1, kind: 1, snapshot: 1, eventId: 1 }, { unique: true });
cache.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const attempt = new Schema<CalendarAttempt>({ _id: String, userId: String, sessionId: String, expiresAt: Date, consumed: Boolean }, { collection: 'calendar_attempts' });
attempt.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const channel = new Schema<CalendarChannel>({ _id: String, userId: String, generation: Number, calendarId: String,
  tokenHash: { type: String, select: false }, resourceId: String, expiresAt: Date, active: Boolean }, { collection: 'calendar_channels' });
channel.index({ userId: 1, generation: 1, active: 1 }); channel.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const calendarModels = [
  { name: 'CalendarConnection', schema: connection }, { name: 'CalendarJob', schema: job },
  { name: 'CalendarCache', schema: cache }, { name: 'CalendarAttempt', schema: attempt },
  { name: 'CalendarChannel', schema: channel },
];
@Module({ imports: [MongooseModule.forFeature(calendarModels)], exports: [MongooseModule] })
export class CalendarPersistenceModule {}
