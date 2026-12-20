import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { CalendarConfig } from './calendar.config.js';
import { CalendarFailure } from './calendar.policy.js';
import { randomUUID } from 'node:crypto';

// One atomic admission for project and connection. Each HTTP page/refresh counts, not each job.
const admit = `
if redis.call('GET',KEYS[3]) then return {2,-1} end
local clock=redis.call('TIME'); local now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
local cost=tonumber(ARGV[1]); local wait=0
for i=1,2 do
  redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',now-60000)
  local old=tonumber(redis.call('GET',KEYS[i+3]) or '0'); local ttl=redis.call('PTTL',KEYS[i+3])
  if ttl == -2 or ttl == 0 then old=0 end
  local count=redis.call('ZCARD',KEYS[i]); local limit=tonumber(ARGV[i+1])
  local needed=count+old+cost-limit
  if needed>0 then
    local expiry=ttl<0 and math.huge or now+ttl
    local rows=redis.call('ZRANGE',KEYS[i],0,-1,'WITHSCORES'); local used=false; local deadline=-1
    for j=2,#rows,2 do
      local ends=tonumber(rows[j])+60000
      if not used and expiry<=ends then needed=needed-old; used=true; if needed<=0 then deadline=expiry-now; break end end
      needed=needed-1; if needed<=0 then deadline=ends-now; break end
    end
    if needed>0 and not used and expiry<math.huge then deadline=expiry-now; needed=needed-old end
    if needed>0 or deadline<0 then return {1,-1} end
    wait=math.max(wait,deadline)
  end
end
if wait>0 then return {1,wait} end
if ARGV[4]=='reserve' then
  for i=1,cost do
    redis.call('ZADD',KEYS[1],now,ARGV[5]..':'..i); redis.call('ZADD',KEYS[2],now,ARGV[5]..':'..i)
  end
  redis.call('PEXPIRE',KEYS[1],60000); redis.call('PEXPIRE',KEYS[2],60000)
end
return {0,0}`;
@Injectable()
export class CalendarQuota implements OnModuleDestroy {
  private connection?: Redis;
  constructor(private readonly config: CalendarConfig) {}
  redis() {
    this.config.require();
    if (!this.connection) {
      this.connection = new Redis(this.config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
      this.connection.on('error', () => { /* No URLs or credential-bearing error messages logged. */ });
    }
    return this.connection;
  }
  async connect() { const redis = this.redis(); if (redis.status === 'wait') await redis.connect(); return redis; }
  async reserve(userId: string, cost = 1) {
    try {
      if (!Number.isSafeInteger(cost) || cost < 1 || cost > Math.min(this.config.projectPerMinute, this.config.connectionPerMinute)) throw new CalendarFailure('RATE_LIMITED', 429, 60000);
      const [code, wait] = await this.check(userId, cost, 'reserve');
      if (code) throw new CalendarFailure(code === 2 || wait < 0 ? 'QUOTA_PAUSED' : 'RATE_LIMITED', 429, Math.max(0, wait));
      await this.recordObservation();
    } catch (error) {
      if (error instanceof CalendarFailure) { await this.recordObservation('lens', error.code); throw error; }
      throw new CalendarFailure('TRANSPORT_UNAVAILABLE');
    }
  }
  /** Aggregate operational telemetry only. Never stores identities, requests or provider messages. */
  async recordObservation(source?: 'lens' | 'google', code?: string) {
    try {
      const redis = await this.connect(), now = new Date();
      const key = 'lens-calendar:observability:' + now.toISOString().slice(0, 10);
      const pipeline = redis.multi().set('lens-calendar:observability:since', now.toISOString(), 'NX');
      if (source && (code === 'RATE_LIMITED' || code === 'QUOTA_PAUSED')) pipeline.hincrby(key, source + ':' + code, 1).expire(key, 8 * 86400);
      await pipeline.exec();
    } catch { /* Telemetry failure must never alter admission, backoff or the original error. */ }
  }

  /** Read-only snapshot: no reserve(), no quota reset, no account bucket enumeration. */
  async monitoring() {
    const policy = { projectPerMinute: this.config.projectPerMinute, connectionPerMinute: this.config.connectionPerMinute };
    if (!this.config.ready()) return { configured: false, ok: false, policy };
    try {
      const redis = await this.connect();
      const values = await redis.eval(`
local time=redis.call('TIME'); local now=tonumber(time[1])*1000+math.floor(tonumber(time[2])/1000)
local rows=redis.call('ZRANGEBYSCORE',KEYS[1],'('..(now-60000),'+inf','WITHSCORES')
local old=tonumber(redis.call('GET',KEYS[2]) or '0'); local ttl=redis.call('PTTL',KEYS[2])
if ttl == -2 or ttl == 0 then old=0 end
local count=#rows/2; local needed=count+old+1-tonumber(ARGV[1]); local wait=0
if needed>0 then
 local expiry=ttl<0 and math.huge or now+ttl; local used=false; wait=-1
 for j=2,#rows,2 do
  local ends=tonumber(rows[j])+60000
  if not used and expiry<=ends then needed=needed-old; used=true; if needed<=0 then wait=expiry-now; break end end
  needed=needed-1; if needed<=0 then wait=ends-now; break end
 end
 if needed>0 and not used and expiry<math.huge then needed=needed-old; if needed<=0 then wait=expiry-now end end
end
return {count+old,redis.call('EXISTS',KEYS[3]),wait,now}`, 3,
      'lens-calendar:rolling:project', 'lens-calendar:project-minute', 'lens-calendar:breaker', policy.projectPerMinute) as number[];
      const days = Array.from({ length: 7 }, (_, i) => new Date(values[3] - (6 - i) * 86400000).toISOString().slice(0, 10));
      const pipeline = redis.pipeline().get('lens-calendar:observability:since');
      for (const day of days) pipeline.hgetall('lens-calendar:observability:' + day);
      const rows = await pipeline.exec();
      if (!rows || rows.some(([error]) => error)) throw new Error('METRICS_UNAVAILABLE');
      const history = days.map((date, i) => {
        const row = rows[i + 1][1] as Record<string, string>;
        const count = (field: string) => { const n = Number(row[field] || 0); if (!Number.isSafeInteger(n) || n < 0) throw new Error('METRICS_INVALID'); return n; };
        return { date, lensRate: count('lens:RATE_LIMITED'), lensQuota: count('lens:QUOTA_PAUSED'), googleRate: count('google:RATE_LIMITED'), googleQuota: count('google:QUOTA_PAUSED') };
      });
      return { configured: true, ok: true, policy, used: values[0], quotaPaused: values[1] === 1,
        retryAt: values[1] || values[2] < 0 ? null : values[2] > 0 ? new Date(values[3] + values[2]).toISOString() : null,
        blocked: values[1] === 1 || values[2] !== 0, observedSince: rows[0][1] as string | null, history };
    } catch { return { configured: true, ok: false, policy }; }
  }
  private async check(userId: string, cost: number, mode: 'reserve' | 'inspect') {
    return await (await this.connect()).eval(admit, 5, 'lens-calendar:rolling:project', `lens-calendar:rolling:user:${userId}`, 'lens-calendar:breaker',
      'lens-calendar:project-minute', `lens-calendar:user-minute:${userId}`, cost, this.config.projectPerMinute, this.config.connectionPerMinute, mode, randomUUID()) as [number, number];
  }
  async availability(userId: string) {
    try {
      const [code, wait] = await this.check(userId, 1, 'inspect');
      return { blocked: code !== 0, reason: code === 2 || wait < 0 ? 'quota' as const : code ? 'budget' as const : null, retryAt: wait > 0 ? new Date(Date.now() + wait) : null };
    } catch { throw new CalendarFailure('TRANSPORT_UNAVAILABLE'); }
  }
  async pauseProject() { await (await this.connect()).set('lens-calendar:breaker', 'quota'); }
  // Unknown reset time remains paused. Operator clears only after checking actual provider allocation.
  async onModuleDestroy() { if (this.connection) this.connection.disconnect(); }
}
