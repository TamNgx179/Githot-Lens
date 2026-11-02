import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_CSP, mountAdminUi } from '../src/features/platform-admin/admin-static.js';

describe('admin static UI mount', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'lens-admin-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Lens Admin</title>');
    writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
    writeFileSync(join(dir, '.env'), 'SECRET=1');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is off unless explicitly enabled', () => {
    const app = express();
    expect(mountAdminUi(app, {})).toBe(false);
  });
  it('fails fast when enabled without a build', () => {
    expect(() => mountAdminUi(express(), { LENS_ADMIN_UI: 'true', LENS_ADMIN_UI_DIR: join(dir, 'missing') })).toThrow();
  });
  it('serves index no-store and hashed assets immutable, with strict security headers', async () => {
    const app = express();
    expect(mountAdminUi(app, { LENS_ADMIN_UI: 'true', LENS_ADMIN_UI_DIR: dir })).toBe(true);
    await request(app).get('/admin').expect(301);
    const index = await request(app).get('/admin/').expect(200);
    expect(index.text).toContain('Lens Admin');
    expect(index.headers).toMatchObject({ 'content-security-policy': ADMIN_CSP, 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
    expect((await request(app).get('/admin/assets/index-abc.js').expect(200)).headers['cache-control']).toContain('immutable');
    for (const path of ['/admin/.env', '/admin/../package.json', '/admin/%2e%2e/package.json']) {
      const response = await request(app).get(path);
      expect([403, 404]).toContain(response.status); expect(response.text).not.toContain('SECRET');
    }
  });
});
