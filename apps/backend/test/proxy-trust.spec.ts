import 'reflect-metadata';
import { describe, it, expect, afterEach } from '@jest/globals';
import { Controller, Get, Module, Req, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/configure-app.js';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';

@Controller('auth')
class ProbeController {
  @Get('probe') probe(@Req() req: { ip?: string }) { return { ip: req.ip }; }
}
@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('reverse proxy trust (TRUST_PROXY_HOPS)', () => {
  let app: INestApplication | undefined;
  afterEach(async () => { await app?.close(); app = undefined; delete process.env.TRUST_PROXY_HOPS; });

  async function start(hops: string | undefined) {
    if (hops === undefined) delete process.env.TRUST_PROXY_HOPS; else process.env.TRUST_PROXY_HOPS = hops;
    const config = Object.assign(new Configuration(), { mongoUri: 'mongodb://synthetic', jwtSecret: 'x'.repeat(48) });
    config.validate();
    const module = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = module.createNestApplication({ logger: false });
    const runtime = configureApp(app, config);
    await app.init();
    return runtime;
  }
  const probe = (ip?: string) => {
    const call = request(app!.getHttpServer()).get('/v1/auth/probe');
    return ip ? call.set('X-Forwarded-For', ip) : call;
  };

  it('direct mode ignores a forged X-Forwarded-For', async () => {
    await start(undefined);
    const { body } = await probe('203.0.113.9').expect(200);
    expect(body.ip).not.toBe('203.0.113.9');
  });

  it('one trusted proxy: client IP from the proxy-appended entry, separate limiter buckets', async () => {
    await start('1');
    // Caddy appends the real peer; anything a client prepended stays to the left and is ignored.
    expect((await probe('198.51.100.1, 203.0.113.9').expect(200)).body.ip).toBe('203.0.113.9');
    for (let i = 0; i < 100; i++) await probe('203.0.113.10').expect(200);
    await probe('203.0.113.10').expect(429);
    // Another client behind the same proxy keeps its own budget.
    await probe('203.0.113.11').expect(200);
  });

  it('rejects invalid hop counts at startup', () => {
    for (const value of ['-1', '4', 'abc', '1.5']) {
      process.env.TRUST_PROXY_HOPS = value;
      expect(() => Object.assign(new Configuration(), { mongoUri: 'mongodb://synthetic', jwtSecret: 'x'.repeat(48) }).validate()).toThrow('TRUST_PROXY_HOPS');
    }
  });
});
