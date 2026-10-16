import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { CalendarConfig } from './calendar.config.js';
import { CalendarFailure } from './calendar.policy.js';

// One atomic admission for project and connection. Each HTTP page/refresh counts, not each job.
const admit = `
local breaker=redis.call('GET',KEYS[3]); if breaker then return 2 end
local p=tonumber(redis.call('GET',KEYS[1]) or '0'); local u=tonumber(redis.call('GET',KEYS[2]) or '0')
if p+tonumber(ARGV[1])>tonumber(ARGV[2]) or u+tonumber(ARGV[1])>tonumber(ARGV[3]) then return 1 end
redis.call('INCRBY',KEYS[1],ARGV[1]); redis.call('INCRBY',KEYS[2],ARGV[1])
if p==0 then redis.call('PEXPIRE',KEYS[1],60000) end
if u==0 then redis.call('PEXPIRE',KEYS[2],60000) end
return 0`;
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
      const redis = await this.connect();
      const result = Number(await redis.eval(admit, 3, 'lens-calendar:project-minute', `lens-calendar:user-minute:${userId}`, 'lens-calendar:breaker', cost,
        this.config.projectPerMinute, this.config.connectionPerMinute));
      if (result) throw new CalendarFailure(result === 2 ? 'QUOTA_PAUSED' : 'RATE_LIMITED', 429, 60000);
    } catch (error) { if (error instanceof CalendarFailure) throw error; throw new CalendarFailure('TRANSPORT_UNAVAILABLE'); }
  }
  async pauseProject() { await (await this.connect()).set('lens-calendar:breaker', 'quota'); }
  // Unknown reset time remains paused. Operator clears only after checking actual provider allocation.
  async onModuleDestroy() { if (this.connection) this.connection.disconnect(); }
}
