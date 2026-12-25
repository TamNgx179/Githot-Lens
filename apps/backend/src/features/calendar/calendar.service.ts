import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import type { Principal } from '../auth/security/session.service.js';
import { User } from '../users/schemas/user.schema.js';
import type { CalendarAttempt, CalendarCache, CalendarConnection, CalendarJob } from './calendar.persistence.js';
import { CalendarConfig } from './calendar.config.js';
import { GoogleCalendarTransport } from './google-calendar.transport.js';
import { CalendarFailure } from './calendar.policy.js';
import type { CalendarDeleteDto, CalendarExchangeDto, CalendarSyncDto, CalendarWriteDto } from './calendar.dto.js';
import { CalendarDispatch } from './calendar.dispatch.js';
import { CalendarQuota } from './calendar.quota.js';
import type { WorkerTask } from './worker-task.js';
import { normalizeRepeat, nextCalendarDate, parseRepeat, repeatRRule, type CalendarColor } from './calendar-options.js';
import type { CalendarGrantFence } from '../account-cleanup/account-cleanup.service.js';

export function validDate(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function viewTimezone(value: string): string {
  try {
    if (typeof value !== 'string' || !value || value.length > 80 || /^(?:[+-]|(?:UTC|GMT)[+-])/i.test(value)) throw new Error();
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch { throw new BadRequestException({ code: 'CALENDAR_TIMEZONE_INVALID' }); }
}
/** Reject nonexistent/ambiguous wall times instead of silently moving the appointment. */
export function wallTime(date: string, time: string, timezone: string): string {
  const wall = Date.parse(`${date}T${time}:00Z`);
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch { throw new BadRequestException({ code: 'CALENDAR_TIMEZONE_INVALID' }); }
  const parts = (instant: number) => {
    const p = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(item => [item.type, item.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
  const offsets = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 6) {
    const instant = wall + hour * 3600000; offsets.add(Date.parse(parts(instant) + ':00Z') - instant);
  }
  const candidates = [...offsets].map(offset => wall - offset).filter(instant => parts(instant) === `${date}T${time}`);
  if (candidates.length !== 1) throw new BadRequestException({ code: candidates.length ? 'CALENDAR_DST_AMBIGUOUS' : 'CALENDAR_DST_GAP' });
  return new Date(candidates[0]).toISOString();
}
export function toCalendarView(event: any, timezone: string) {
  const allDay = Boolean(event.start?.date);
  const format = (value: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(item => [item.type, item.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  if (!event.start || !event.end) return null;
  const start = allDay ? { date: event.start.date, time: '' } : format(event.start.dateTime);
  const end = allDay ? { date: event.end.date, time: '' } : format(event.end.dateTime);
  const ruleZone = event.start?.timeZone || timezone;
  const ruleDate = allDay ? start.date : (() => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ruleZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(event.start.dateTime)).map(item => [item.type, item.value]));
    return `${p.year}-${p.month}-${p.day}`;
  })();
  return { id: event.id, date: start.date, endDate: end.date, title: String(event.summary || ''), start: start.time, end: end.time,
    location: String(event.location || ''), note: String(event.description || '').replace(/<[^>]*>/g, ''), allDay, etag: event.etag,
    recurrence: parseRepeat(event.recurrence, ruleDate, ruleZone), series: Boolean(event.recurrence?.length),
    recurringEventId: event.recurringEventId, originalStartTime: event.originalStartTime?.dateTime || event.originalStartTime?.date,
    ...(event.reminders?.useDefault === false && (event.reminders.overrides?.length ?? 0) === 0 ? { reminderMinutes: null } :
      event.reminders?.useDefault === false && event.reminders.overrides?.length === 1 && event.reminders.overrides[0].method === 'popup' &&
        Number.isInteger(event.reminders.overrides[0].minutes) ? { reminderMinutes: event.reminders.overrides[0].minutes } : {}),
    colorKey: event.colorId || null, color: event.lensColor, colorEditable: !event.eventLabelId,
    eventTimezone: event.start?.timeZone || timezone, startInstant: allDay ? null : event.start.dateTime, endInstant: allDay ? null : event.end.dateTime,
    editable: start.date >= '2026-01-01' && start.date <= '2100-12-31' && parseRepeat(event.recurrence, ruleDate, ruleZone) !== undefined &&
      (!event.recurringEventId || Boolean(event.originalStartTime?.dateTime || event.originalStartTime?.date)) &&
      (!event.eventType || event.eventType === 'default') };
}
@Injectable()
export class CalendarService implements OnModuleInit {
  /** Other features add their work here; the single worker runtime drives it. */
  readonly workerTasks: WorkerTask[] = [];
  private colorCache?: { at: number; items: CalendarColor[] };
  async colors(userId: string) {
    const c = await this.current(userId);
    if (c.status !== 'connected') throw new ConflictException({ code: 'CALENDAR_PAUSED' });
    if (!this.colorCache || this.colorCache.at < Date.now() - 3600000) {
      const value = await this.google.call(c.quotaIdentity || userId, await this.access(c), 'colors');
      const items = Object.entries(value.event || {}).slice(0, 64).flatMap(([key, raw]) => {
        const color = (raw as any)?.background;
        return key.length <= 128 && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? [{ key, color, name: color }] : [];
      });
      this.colorCache = { at: Date.now(), items };
    }
    if (!await this.connections.exists({ userId, generation: c.generation, calendarId: c.calendarId, status: 'connected' })) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
    return { calendarId: c.calendarId!, generation: c.generation, items: this.colorCache.items };
  }
  async inspectEvent(userId: string, id: string, timezone?: string) {
    if (timezone !== undefined) viewTimezone(timezone);
    if (!/^[a-zA-Z0-9_-]{1,1024}$/.test(id)) throw new BadRequestException({ code: 'CALENDAR_EVENT_INVALID' });
    const c = await this.current(userId);
    if (c.status !== 'connected') throw new ConflictException({ code: 'CALENDAR_PAUSED' });
    let event;
    try { event = await this.google.call(c.quotaIdentity || userId, await this.access(c), `calendars/${encodeURIComponent(c.calendarId!)}/events/${encodeURIComponent(id)}`); }
    catch (error) {
      if (error instanceof CalendarFailure && error.code === 'EVENT_GONE') throw new NotFoundException({ code: 'CALENDAR_EVENT_GONE' });
      throw new ServiceUnavailableException({ code: error instanceof CalendarFailure ? error.code : 'CALENDAR_UNAVAILABLE' });
    }
    if (!await this.connections.exists({ userId, generation: c.generation, calendarId: c.calendarId, status: 'connected' })) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
    if (event.status === 'cancelled') throw new NotFoundException({ code: 'CALENDAR_EVENT_GONE' });
    return toCalendarView(event, viewTimezone(timezone ?? c.timezone ?? 'UTC'));
  }
  constructor(@InjectModel('CalendarConnection') readonly connections: Model<CalendarConnection>,
    @InjectModel('CalendarJob') readonly jobs: Model<CalendarJob>,
    @InjectModel('CalendarCache') readonly cache: Model<CalendarCache>,
    @InjectModel('CalendarAttempt') readonly attempts: Model<CalendarAttempt>,
    @InjectModel(User.name) readonly users: Model<User>, @InjectConnection() readonly db: Connection,
    readonly config: CalendarConfig, readonly google: GoogleCalendarTransport, readonly dispatch: CalendarDispatch, readonly quota: CalendarQuota) {}
  async onModuleInit() { for (const model of [this.connections, this.jobs, this.cache, this.attempts]) await model.createIndexes(); }
  async start(principal: Principal) {
    this.config.require();
    if (await this.attempts.countDocuments({ userId: principal.userId, expiresAt: { $gt: new Date() } }) >= 5) throw new ConflictException({ code: 'CALENDAR_CONNECT_COOLDOWN' });
    const id = randomUUID();
    await this.attempts.create({ _id: id, userId: principal.userId, sessionId: principal.sessionId, expiresAt: new Date(Date.now() + 10 * 60000) });
    return { attemptId: id, serverClientId: this.config.clientId };
  }
  async exchange(principal: Principal, dto: CalendarExchangeDto) {
    this.config.require();
    const attempt = await this.attempts.findOneAndUpdate({ _id: dto.attemptId, userId: principal.userId, sessionId: principal.sessionId,
      expiresAt: { $gt: new Date() }, consumed: { $ne: true } }, { $set: { consumed: true } });
    if (!attempt) throw new BadRequestException({ code: 'CALENDAR_GRANT_EXPIRED' });
    let credentials, quotaIdentity: string, accountEmail = '';
    try {
      credentials = await this.google.exchange(principal.userId, dto.serverAuthCode);
      const primary = await this.google.call(principal.userId, credentials.accessToken, 'users/me/calendarList/primary');
      if (!primary.id) throw new CalendarFailure('PERMISSION_REQUIRED');
      quotaIdentity = createHash('sha256').update(primary.id).digest('hex');
      accountEmail = typeof primary.id === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(primary.id) ? primary.id : '';
    }
    catch (error) { if (error instanceof CalendarFailure) throw new BadRequestException({ code: error.code }); throw error; }
    await this.db.transaction(async session => {
      const user = await this.users.findOneAndUpdate({ _id: principal.userId, status: 'active', authVersion: principal.authVersion }, { $inc: { authVersion: 0 } }, { session });
      if (!user) throw new NotFoundException({ code: 'CALENDAR_NOT_FOUND' });
      const grant = await this.db.collection<CalendarGrantFence>('calendar_grant_cleanup').findOneAndUpdate({ _id: quotaIdentity },
        { $inc: { version: 1 }, $set: { expiresAt: new Date(Date.now() + 2 * 86400000) } }, { session, upsert: true, returnDocument: 'after' });
      if (grant?.blockedUntil && grant.blockedUntil > new Date()) throw new ConflictException({ code: 'CALENDAR_CLEANUP_PENDING' });
      await this.connections.findOneAndUpdate({ userId: principal.userId }, { $inc: { generation: 1 }, $set: { status: 'connected', lastSeenAt: new Date(), quotaIdentity, accountEmail, credentials: this.config.encrypt(credentials) },
        $unset: { calendarId: 1, calendarName: 1, syncToken: 1, syncRevision: 1, viewRevision: 1, error: 1, pauseUntil: 1, lease: 1, leaseUntil: 1, nextSyncAt: 1 } }, { session, upsert: true });
      await this.jobs.updateMany({ userId: principal.userId, kind: { $ne: 'disconnect-cleanup' }, state: { $nin: ['done', 'failed', 'cancelled'] } }, { $set: { state: 'cancelled' } }, { session });
      await this.cache.deleteMany({ userId: principal.userId }, { session });
      await this.db.collection('calendar_channels').deleteMany({ userId: principal.userId }, { session });
    });
    return this.status(principal.userId);
  }
  async status(userId: string) {
    const c = await this.connections.findOne({ userId }).lean();
    const view = c?.calendarId ? await this.jobs.findOne({ userId, generation: c.generation, kind: 'view' }).sort({ createdAt: -1 }).select('+payload').lean() : null;
    const rateWait = c?.calendarId ? await this.jobs.findOne({ userId, generation: c.generation, calendarId: c.calendarId,
      state: 'waiting', error: 'RATE_LIMITED', dueAt: { $gt: new Date() }, deadline: { $gt: new Date() } }).sort({ dueAt: -1 }).select('dueAt error').lean() : null;
    // Unknown project/daily reset must never masquerade as an old minute cooldown.
    let budget: { blocked: boolean; reason: 'quota' | 'budget' | 'unavailable' | null; retryAt: Date | null } = { blocked: false, reason: null, retryAt: null };
    if (c?.calendarId && c.status !== 'disconnected' && this.config.ready()) {
      try { budget = await this.quota.availability(c.quotaIdentity || userId); }
      catch { budget = { blocked: true, reason: 'unavailable', retryAt: null }; }
    }
    const unknown = c?.status === 'quota_paused' && (c.error === 'QUOTA_PAUSED' || !c.pauseUntil) || budget.blocked && !budget.retryAt;
    const deadlines = [c?.pauseUntil, rateWait?.dueAt, budget.retryAt].filter((value): value is Date => Boolean(value));
    const retryAt = unknown ? null : deadlines.length ? new Date(Math.max(...deadlines.map(value => value.getTime()))) : null;
    const blocked = Boolean(unknown || retryAt && retryAt.getTime() > Date.now());
    return { supportsLocation: true, configured: this.config.ready(), status: c?.status || 'disconnected', calendarId: c?.calendarId || null,
      generation: c?.generation || 0,
      calendarName: c?.calendarName || null, accountEmail: c?.accountEmail || null, timezone: c?.timezone || null, lastSyncedAt: c?.viewLastSyncedAt || null,
      retryAt, manualRefresh: { blocked, reason: budget.blocked ? budget.reason : unknown ? 'quota' : blocked ? 'provider-backoff' : null, retryAt },
      serverNow: new Date().toISOString(), error: c?.error || rateWait?.error || null, webhookEnabled: Boolean(this.config.webhookUrl),
      syncJob: view ? { id: view._id, state: view.state, error: view.error || null, retryAt: view.dueAt, window: view.payload } : null };
  }
  async current(userId: string, selected = true) {
    this.config.require(); const c = await this.connections.findOne({ userId, status: { $ne: 'disconnected' } }).select('+credentials +syncToken');
    if (!c?.credentials || (selected && !c.calendarId)) throw new ConflictException({ code: 'CALENDAR_CONNECT_REQUIRED' });
    return c;
  }
  async access(c: CalendarConnection) {
    const credentials = this.config.decrypt(c.credentials!);
    if (credentials.expiresAt > Date.now() + 60000) return credentials.accessToken as string;
    const refreshed = await this.google.token(c.quotaIdentity || c.userId, { refresh_token: credentials.refreshToken, grant_type: 'refresh_token' });
    const next = this.config.encrypt({ ...credentials, accessToken: refreshed.access_token, expiresAt: Date.now() + Number(refreshed.expires_in || 3600) * 1000 });
    const updated = await this.connections.updateOne({ userId: c.userId, generation: c.generation, credentials: c.credentials }, { $set: { credentials: next } });
    if (!updated.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED', 409);
    return refreshed.access_token as string;
  }
  async calendars(userId: string, pageToken?: string) {
    const c = await this.current(userId, false);
    const query = new URLSearchParams({ minAccessRole: 'owner', maxResults: '100', ...(pageToken ? { pageToken } : {}) });
    try {
      const result = await this.google.call(c.quotaIdentity || userId, await this.access(c), `users/me/calendarList?${query}`);
      const primary = (result.items || []).find((item: any) => item.primary && item.accessRole === 'owner');
      if (!c.accountEmail && typeof primary?.id === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(primary.id))
        await this.connections.updateOne({ userId, generation: c.generation, status: 'connected' }, { $set: { accountEmail: primary.id } });
      return { items: (result.items || []).filter((item: any) => item.accessRole === 'owner').map((item: any) => ({ id: item.id, name: item.summary, timezone: item.timeZone, primary: Boolean(item.primary) })), nextPageToken: result.nextPageToken || null };
    } catch (error) { throw new ServiceUnavailableException({ code: error instanceof CalendarFailure ? error.code : 'CALENDAR_UNAVAILABLE' }); }
  }
  async select(userId: string, calendarId: string) {
    const c = await this.current(userId, false);
    let calendar;
    try { calendar = await this.google.call(c.quotaIdentity || userId, await this.access(c), `users/me/calendarList/${encodeURIComponent(calendarId)}`); }
    catch { throw new BadRequestException({ code: 'CALENDAR_PERMISSION_REQUIRED' }); }
    if (calendar.accessRole !== 'owner') throw new BadRequestException({ code: 'CALENDAR_PERMISSION_REQUIRED' });
    if (await this.jobs.exists({ userId, state: 'running', kind: { $in: ['create', 'edit', 'delete'] } })) throw new ConflictException({ code: 'CALENDAR_WRITE_IN_PROGRESS' });
    await this.db.transaction(async session => {
      const changed = await this.connections.updateOne({ userId, generation: c.generation, status: { $ne: 'disconnected' } }, { $inc: { generation: 1 },
        $set: { calendarId, calendarName: calendar.summary, timezone: calendar.timeZone || 'UTC', status: 'connected', lastSeenAt: new Date(), nextSyncAt: new Date() },
        $unset: { syncToken: 1, syncRevision: 1, viewRevision: 1, cooldownUntil: 1, lease: 1, leaseUntil: 1, error: 1, pauseUntil: 1 } }, { session });
      if (!changed.matchedCount) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
      await this.jobs.updateMany({ userId, kind: { $ne: 'disconnect-cleanup' }, state: { $nin: ['done', 'failed'] } }, { $set: { state: 'cancelled' } }, { session });
      await this.cache.deleteMany({ userId }, { session });
      await this.db.collection('calendar_channels').deleteMany({ userId }, { session });
    });
    return this.status(userId);
  }
  makeJob(c: CalendarConnection, kind: CalendarJob['kind'], payload?: Record<string, any>, id: string = randomUUID()): CalendarJob {
    return { _id: id, userId: c.userId, generation: c.generation, calendarId: c.calendarId!, kind, state: 'pending', payload,
      snapshot: randomUUID(), retries: 0, runCount: 0, dueAt: new Date(), deadline: new Date(Date.now() + 24 * 3600000),
      baseSyncToken: c.syncLastSyncedAt && c.syncLastSyncedAt.getTime() > Date.now() - 6 * 86400000 ? c.syncToken : undefined };
  }
  async requestSync(userId: string, dto: CalendarSyncDto, deferred = false, expectedGeneration?: number) {
    const automatic = deferred || dto.trigger === 'automatic';
    dto = { startDate: dto.startDate, endDate: dto.endDate, ...(dto.timezone !== undefined ? { timezone: viewTimezone(dto.timezone) } : {}) };
    if (!validDate(dto.startDate) || !validDate(dto.endDate) || dto.startDate < '2026-01-01' || dto.endDate > '2101-01-01' ||
      dto.endDate <= dto.startDate || Date.parse(dto.endDate) - Date.parse(dto.startDate) > 31 * 86400000) throw new BadRequestException({ code: 'CALENDAR_RANGE_INVALID' });
    const c = await this.current(userId);
    if (expectedGeneration !== undefined && c.generation !== expectedGeneration) return { accepted: false, ...(await this.status(userId)) };
    if (['quota_paused', 'reconnect_required', 'permission_required'].includes(c.status)) return { accepted: false, ...(await this.status(userId)) };
    // Changing viewport or tapping on another device must not bypass an active provider backoff.
    const rateWait = await this.jobs.findOne({ userId, generation: c.generation, calendarId: c.calendarId,
      state: 'waiting', error: 'RATE_LIMITED', dueAt: { $gt: new Date() }, deadline: { $gt: new Date() } }).sort({ dueAt: -1 }).select('dueAt').lean();
    const backoffUntil = Math.max(c.pauseUntil?.getTime() || 0, rateWait?.dueAt.getTime() || 0);
    if (!deferred && backoffUntil > Date.now()) return { accepted: false, ...(await this.status(userId)) };
    if (!automatic && (await this.quota.availability(c.quotaIdentity || userId)).blocked) return { accepted: false, ...(await this.status(userId)) };
    let accepted = false;
    await this.db.transaction(async session => {
      const now = new Date();
      const active = await this.connections.updateOne({ userId, generation: c.generation, status: 'connected' }, { $set: { viewWindow: dto, ...(!automatic ? { viewManual: dto } : {}), ...(deferred ? { viewHintAt: now } : {}) } }, { session });
      if (!active.matchedCount) return;
      const changed = automatic ? await this.connections.updateOne({ userId, generation: c.generation, status: 'connected',
        $or: [{ cooldownUntil: { $lte: now } }, { cooldownUntil: { $exists: false } }] },
        { $set: { cooldownUntil: new Date(Date.now() + 60000) } }, { session }) : { matchedCount: 1 };
      if (!changed.matchedCount && !deferred && JSON.stringify(c.viewWindow) === JSON.stringify(dto)) return;
      // Coalesce already-running same kind, not a second queue per user.
      const existing = await this.jobs.findOne({ userId, generation: c.generation, kind: 'view', state: { $in: ['pending', 'waiting', 'running'] } }).session(session);
      if (existing && !automatic && existing.state !== 'running' && !existing.error && existing.dueAt.getTime() > Date.now()) {
        await this.jobs.updateOne({ _id: existing._id, state: existing.state }, { $set: { dueAt: now } }, { session });
      }
      if (!existing) {
        const fresh = await this.connections.findOne({ userId, generation: c.generation }).session(session);
        const job = this.makeJob(c, 'view', dto);
        job.dueAt = new Date(Math.max(Date.now(), backoffUntil, changed.matchedCount ? 0 : fresh?.cooldownUntil?.getTime() || 0));
        if (!changed.matchedCount) await this.connections.updateOne({ userId, generation: c.generation }, { $set: { cooldownUntil: new Date(job.dueAt.getTime() + 60000) } }, { session });
        await this.jobs.create([job], { session }); accepted = true;
      }
    });
    await this.dispatchViews(userId, c.generation);
    return { accepted, ...(await this.status(userId)) };
  }
  async dispatchViews(userId: string, generation: number) {
    for (const job of await this.jobs.find({ userId, generation, kind: 'view', state: { $in: ['pending', 'waiting'] }, deadline: { $gt: new Date() } }).limit(2).lean())
      await this.dispatch.enqueue(job._id, job.runCount, job.dueAt);
  }
  async remove(userId: string, dto: CalendarDeleteDto) {
    const c = await this.current(userId);
    if (c.status !== 'connected') throw new ConflictException({ code: 'CALENDAR_PAUSED' });
    if (dto.calendarId !== c.calendarId || dto.generation !== c.generation) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
    const id = createHash('sha256').update(userId + ':' + dto.clientRequestId).digest('hex');
    const hash = createHash('sha256').update(JSON.stringify({ kind: 'delete', generation: c.generation, eventId: dto.eventId, etag: dto.etag, ...(dto.scope ? { scope: dto.scope, originalStartTime: dto.originalStartTime } : {}) })).digest('hex');
    const job = this.makeJob(c, 'delete', dto.scope ? { _lens: { scope: dto.scope, originalStartTime: dto.originalStartTime } } : undefined, id); job.payloadHash = hash; job.eventId = dto.eventId; job.etag = dto.etag;
    try {
      await this.db.transaction(async session => {
        const active = await this.connections.updateOne({ userId, generation: c.generation, status: 'connected' }, { $inc: { generation: 0 } }, { session });
        if (!active.matchedCount) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
        if (await this.jobs.countDocuments({ userId, generation: c.generation, kind: { $in: ['create', 'edit', 'delete'] }, state: { $in: ['pending', 'waiting', 'running', 'unknown'] } }).session(session) >= 3 && !await this.jobs.exists({ _id: id, userId }).session(session)) throw new ConflictException({ code: 'CALENDAR_OPERATION_PENDING' });
        await this.jobs.create([job], { session });
      });
    } catch (error: any) {
      if (error.code !== 11000) throw error;
      if ((await this.jobs.findOne({ _id: id, userId }))?.payloadHash !== hash) throw new ConflictException({ code: 'CALENDAR_OPERATION_CONFLICT' });
    }
    const committed = await this.jobs.findOne({ _id: id, userId, state: 'pending' }).lean();
    if (committed) await this.dispatch.enqueue(id, committed.runCount, committed.dueAt);
    return this.operation(userId, dto.clientRequestId);
  }
  async exportCached(userId: string) {
    const eligible = { userId, status: { $in: ['connected', 'quota_paused'] } };
    const connection = await this.connections.findOne(eligible).lean();
    if (!connection?.calendarId || !connection.viewRevision || !connection.viewWindow) {
      throw new ConflictException({ code: 'CALENDAR_EXPORT_UNAVAILABLE' });
    }
    const { calendarId, generation, viewRevision, viewWindow } = connection;
    const snapshot = { userId, calendarId, generation, kind: 'view', snapshot: viewRevision };
    const now = new Date();
    const records = await this.cache.find({ ...snapshot, expiresAt: { $gt: now } })
      .sort({ eventId: 1 }).limit(5001).lean();
    const stillCurrent = await this.connections.exists({ ...eligible, calendarId, generation, viewRevision });
    if (!stillCurrent) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
    const timezone = viewTimezone(viewWindow.timezone ?? connection.timezone ?? 'UTC');
    const items = records.slice(0, 5000).flatMap(record => {
      if (record.expiresAt <= new Date()) return [];
      const event = toCalendarView(record.data, timezone);
      return event ? [{
        title: event.title, date: event.date, start: event.start, endDate: event.endDate, end: event.end,
        allDay: event.allDay, timezone, startInstant: event.startInstant, endInstant: event.endInstant,
        location: event.location, note: event.note,
      }] : [];
    });
    return { generation, calendarName: connection.calendarName || 'Google Calendar',
      startDate: viewWindow.startDate, endDate: viewWindow.endDate, partial: true, items,
      truncated: records.length > 5000 };
  }
  async events(userId: string, timezone?: string) {
    if (timezone !== undefined) viewTimezone(timezone);
    const c = await this.connections.findOneAndUpdate({ userId }, { $set: { lastSeenAt: new Date() } }, { returnDocument: 'after' }).lean();
    if (!c?.viewRevision || !c.calendarId) return { items: [], ...(timezone ? { viewTimezone: timezone } : {}), ...(await this.status(userId)) };
    const records = await this.cache.find({ userId, generation: c.generation, kind: 'view', snapshot: c.viewRevision, expiresAt: { $gt: new Date() } }).limit(5000).lean();
    const zone = viewTimezone(timezone ?? c.timezone ?? 'UTC');
    // Acknowledge the validated caller spelling: Node/ICU and Android may resolve IANA aliases differently.
    return { items: records.map(record => toCalendarView({ ...record.data, lensColor: this.colorCache?.items.find(color => color.key === record.data.colorId)?.color }, zone)).filter(Boolean), viewTimezone: timezone ?? zone, ...(await this.status(userId)) };
  }
  /** Times already taken in the chosen calendar within [from, to), read live and without event names. Events marked as free are left out. */
  async taken(userId: string, from: Date, to: Date): Promise<{ start: Date; end: Date }[]> {
    const c = await this.current(userId);
    if (c.status !== 'connected') return [];
    const query = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '20', fields: 'items(status,transparency,start,end)' });
    const page = await this.google.call(c.quotaIdentity || userId, await this.access(c), `calendars/${encodeURIComponent(c.calendarId!)}/events?${query}`);
    return (Array.isArray(page.items) ? page.items : []).flatMap((event: any) => {
      const start = new Date(event?.start?.dateTime ?? NaN), end = new Date(event?.end?.dateTime ?? NaN);
      return event?.status !== 'cancelled' && event?.transparency !== 'transparent' && +start < +to && +end > +from ? [{ start, end }] : [];
    });
  }
  async write(userId: string, dto: CalendarWriteDto) {
    const lastDate = dto.endDate || dto.date;
    if (!validDate(dto.date) || !validDate(lastDate) || dto.date < '2026-01-01' || lastDate > '2100-12-31' || lastDate < dto.date ||
      !dto.title.trim() || !dto.allDay && lastDate === dto.date && dto.end <= dto.start || Boolean(dto.eventId) !== Boolean(dto.etag)) throw new BadRequestException({ code: 'CALENDAR_EVENT_INVALID' });
    const c = await this.current(userId);
    if (c.status !== 'connected') throw new ConflictException({ code: 'CALENDAR_PAUSED' });
    if (dto.calendarId !== c.calendarId || dto.generation !== c.generation) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
    viewTimezone(dto.timezone);
    let repeat;
    try { repeat = normalizeRepeat(dto.recurrence, dto.date); } catch { throw new BadRequestException({ code: 'CALENDAR_REPEAT_INVALID' }); }
    if (dto.scope === 'instance' && dto.recurrence !== undefined) throw new BadRequestException({ code: 'CALENDAR_REPEAT_SCOPE_INVALID' });
    if (dto.colorKey && !(await this.colors(userId)).items.some(color => color.key === dto.colorKey)) throw new BadRequestException({ code: 'CALENDAR_COLOR_INVALID' });
    const location = dto.location?.replace(/[\s\p{Cc}]+/gu, ' ').trim();
    const payload: Record<string, any> = { summary: dto.title.trim(),
      start: dto.allDay ? { date: dto.date } : { dateTime: wallTime(dto.date, dto.start, dto.timezone), timeZone: dto.timezone },
      end: dto.allDay ? { date: nextCalendarDate(lastDate) } : { dateTime: wallTime(lastDate, dto.end, dto.timezone), timeZone: dto.timezone },
      ...(dto.recurrence !== undefined ? { recurrence: repeat ? ['RRULE:' + repeatRRule(repeat, !dto.allDay && repeat.until ? new Date(Date.parse(wallTime(repeat.until, '23:59', dto.timezone)) + 59000).toISOString() : undefined)] : [] } : {}),
      ...(dto.reminderMinutes !== undefined ? { reminders: { useDefault: false,
        overrides: dto.reminderMinutes === null ? [] : [{ method: 'popup', minutes: dto.reminderMinutes }] } } : {}),
      ...(dto.colorKey !== undefined ? { colorId: dto.colorKey } : {}),
      ...(location || location === '' && dto.eventId ? { location } : {}),
      ...(dto.scope ? { _lens: { scope: dto.scope, originalStartTime: dto.originalStartTime } } : {}) };
    const hash = createHash('sha256').update(JSON.stringify({ generation: c.generation, payload, eventId: dto.eventId, etag: dto.etag })).digest('hex');
    // A caller's UUID is namespaced to its owner; never reveal another owner's job.
    const id = createHash('sha256').update(userId + ':' + dto.clientRequestId).digest('hex');
    const job = this.makeJob(c, dto.eventId ? 'edit' : 'create', payload, id);
    if (await this.jobs.countDocuments({ userId, generation: c.generation, state: { $in: ['pending', 'waiting', 'running', 'unknown'] }, kind: { $in: ['create', 'edit', 'delete'] } }) >= 3 && !await this.jobs.exists({ _id: id, userId }))
      throw new ConflictException({ code: 'CALENDAR_OPERATION_PENDING' });
    job.payloadHash = hash; job.eventId = dto.eventId || createHash('sha256').update(id).digest('hex'); job.etag = dto.etag;
    try {
      await this.db.transaction(async session => {
        const active = await this.connections.updateOne({ userId, generation: c.generation, status: 'connected' }, { $inc: { generation: 0 } }, { session });
        if (!active.matchedCount) throw new ConflictException({ code: 'CALENDAR_CONNECTION_CHANGED' });
        await this.jobs.create([job], { session });
      });
    } catch (error: any) {
      if (error.code !== 11000) throw error;
      const old = await this.jobs.findOne({ _id: id, userId });
      if (old?.payloadHash !== hash) throw new ConflictException({ code: 'CALENDAR_OPERATION_CONFLICT' });
    }
    const committed = await this.jobs.findOne({ _id: id, userId, state: 'pending', dueAt: { $lte: new Date() } }).lean();
    if (committed) await this.dispatch.enqueue(committed._id, committed.runCount);
    return this.operation(userId, dto.clientRequestId);
  }
  async operation(userId: string, clientRequestId: string, timezone?: string) {
    if (timezone !== undefined) viewTimezone(timezone);
    const id = createHash('sha256').update(userId + ':' + clientRequestId).digest('hex');
    const job = await this.jobs.findOne({ _id: id, userId, kind: { $in: ['create', 'edit', 'delete'] }, createdAt: { $gt: new Date(Date.now() - 7 * 86400000) } }).lean();
    if (!job) throw new NotFoundException({ code: 'CALENDAR_OPERATION_NOT_FOUND' });
    return { clientRequestId, state: job.state, error: job.error || null, retryAt: job.state === 'waiting' ? job.dueAt : null,
      deletedId: job.kind === 'delete' && job.state === 'done' ? job.eventId : null,
      event: job.result ? toCalendarView(job.result, viewTimezone(timezone ?? job.result.start?.timeZone ?? 'UTC')) : null };
  }
  async retryDelete(userId: string, clientRequestId: string) {
    const c = await this.current(userId);
    const id = createHash('sha256').update(userId + ':' + clientRequestId).digest('hex');
    const job = await this.jobs.findOneAndUpdate({ _id: id, userId, generation: c.generation, calendarId: c.calendarId, kind: 'delete', state: 'unknown', deadline: { $gt: new Date() } },
      { $set: { state: 'pending', dueAt: new Date(), retries: 0 } }, { returnDocument: 'after' }).lean();
    if (job) await this.dispatch.enqueue(id, job.runCount, job.dueAt);
    return this.operation(userId, clientRequestId);
  }
  async disconnect(userId: string, expectedGeneration?: number) {
    await this.db.transaction(async session => {
      const previous = await this.connections.findOneAndUpdate({ userId, status: { $ne: 'disconnected' },
        ...(expectedGeneration !== undefined ? { generation: expectedGeneration } : {}) },
        { $inc: { generation: 1 }, $set: { status: 'disconnected' },
        $unset: { credentials: 1, calendarId: 1, calendarName: 1, accountEmail: 1, syncToken: 1, syncRevision: 1, viewRevision: 1, nextSyncAt: 1, lease: 1, leaseUntil: 1, viewWindow: 1, viewManual: 1, watchDueAt: 1, viewHintAt: 1,
          quotaIdentity: 1, timezone: 1, cooldownUntil: 1, lastSeenAt: 1, syncLastSyncedAt: 1, viewLastSyncedAt: 1,
          lastSyncedAt: 1, pauseUntil: 1, error: 1 } }, { session, returnDocument: 'before' }).select('+credentials');
      if (!previous && expectedGeneration !== undefined) return;
      if (previous?.credentials && previous.calendarId && this.config.ready()) {
        const channels = await this.db.collection('calendar_channels').find({ userId, generation: previous.generation,
          resourceId: { $type: 'string' }, expiresAt: { $gt: new Date() } }, { session }).limit(25).toArray();
        if (channels.length) await this.jobs.create([this.makeJob({ ...previous.toObject(), syncToken: undefined }, 'disconnect-cleanup', {
          credentials: previous.credentials, quotaIdentity: previous.quotaIdentity,
          channels: channels.map(channel => ({ id: channel._id, resourceId: channel.resourceId })),
        })], { session });
      }
      const old = { userId, kind: { $ne: 'disconnect-cleanup' as const } };
      await this.jobs.updateMany({ ...old, state: { $nin: ['done', 'failed', 'cancelled'] } },
        { $set: { state: 'cancelled' }, $unset: { lease: 1, leaseUntil: 1 } }, { session });
      await this.jobs.updateMany(old, { $unset: { payload: 1, result: 1, pageToken: 1, baseSyncToken: 1, eventId: 1, etag: 1 } }, { session });
      await this.cache.deleteMany({ userId }, { session }); await this.attempts.deleteMany({ userId }, { session });
      await this.db.collection('calendar_channels').deleteMany({ userId }, { session });
    });
    return { ok: true, googlePermissionRemoval: 'manual' as const };
  }
}
