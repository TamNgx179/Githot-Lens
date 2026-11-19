import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFeatureRuntime, type LocalDatabase } from '../local-feature-runtime';
import { SessionManager, type AuthTokens } from '../../features/auth/services/session-manager';
import type { ChatTransport } from '../../features/chat/types/chat.types';

const tokens = (owner = 'owner-a'): AuthTokens => ({ accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresIn: 300,
  user: { id: owner, email: `${owner}@example.invalid`, emailVerified: true, roles: ['user'] } });
function setup(path = ':memory:', cleanupExternal?: (ownerId: string) => Promise<void>) {
  const sqlite = new DatabaseSync(path);
  const db: LocalDatabase = {
    async execAsync(sql) { sqlite.exec(sql); },
    async runAsync(sql, ...args) { return { changes: Number(sqlite.prepare(sql).run(...args).changes) }; },
    async getFirstAsync<T>(sql: string, ...args: (string | number | null)[]) { return (sqlite.prepare(sql).get(...args) as T | undefined) ?? null; },
    async getAllAsync<T>(sql: string, ...args: (string | number | null)[]) { return sqlite.prepare(sql).all(...args) as T[]; },
  };
  let owner = 'owner-a';
  const manager = new SessionManager({ get: async () => null, set: async () => {}, clear: async () => {} }, {
    login: async () => tokens(owner), google: async () => tokens(owner), refresh: async () => tokens(owner), logout: async () => {},
  });
  let number = 0;
  const open = jest.fn(async () => db);
  const runtime = new LocalFeatureRuntime(open, () => `synthetic-${++number}`, cleanupExternal);
  const transport: ChatTransport = { async *stream() { yield { type: 'complete' }; } };
  return { db, sqlite, manager, runtime, transport, open, setOwner: (value: string) => { owner = value; }, close() { runtime.stop(); sqlite.close(); } };
}

it('shares one initializer and persists real SQLite data across runtime remounts', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'test', password: 'synthetic' });
    const [first, second] = await Promise.all([s.runtime.get(s.manager, s.transport), s.runtime.get(s.manager, s.transport)]);
    expect(first).toBe(second); expect(s.open).toHaveBeenCalledTimes(1);
    await first.documents.importText('Notes', 'local text');
    const conversation = await first.chat.create(); await first.chat.queue(conversation.id, 'A local question');
    s.runtime.stop();
    const restored = await s.runtime.get(s.manager, s.transport);
    expect((await restored.documents.list())[0].name).toBe('Notes');
    expect((await restored.chat.read(conversation.id)).turns[0].status).toBe('queued');
  } finally { s.close(); }
});
it('invalidates synchronously on logout and same-owner login, then isolates another owner', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    const old = await s.runtime.get(s.manager, s.transport); const stop = jest.fn(); old.onStop(stop);
    await old.documents.importText('Private', 'owner a');
    const logout = s.manager.logout();
    expect(old.isCurrent()).toBe(false); expect(stop).toHaveBeenCalledTimes(1);
    await logout; await s.manager.login({ email: 'x', password: 'x' });
    const same = await s.runtime.get(s.manager, s.transport);
    expect(same.epoch).not.toBe(old.epoch); expect(await same.documents.list()).toHaveLength(1);
    await expect(old.documents.importText('late', 'no')).rejects.toThrow('SESSION_CHANGED');
    await s.manager.logout(); s.setOwner('owner-b'); await s.manager.login({ email: 'x', password: 'x' });
    const next = await s.runtime.get(s.manager, s.transport); expect(await next.documents.list()).toEqual([]);
  } finally { s.close(); }
});
it('drains an in-flight write before acknowledged account erasure, with no late resurrection', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    const feature = await s.runtime.get(s.manager, s.transport);
    const run = s.db.runAsync.bind(s.db);
    let release!: () => void; let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const waiting = new Promise<void>(resolve => { release = resolve; });
    s.db.runAsync = async (sql, ...args) => { if (sql.startsWith('INSERT INTO thanh_documents')) { entered(); await waiting; } return run(sql, ...args); };
    const write = feature.documents.importText('late', 'content'); void write.catch(() => undefined);
    await started; await s.manager.logout();
    const deleted = s.runtime.deleteOwner(feature.ownerId); release();
    const settled = await Promise.allSettled([write, deleted]);
    expect(settled[0].status).toBe('rejected'); expect(settled[1].status).toBe('fulfilled');
    expect(feature.isCurrent()).toBe(false);
    expect(s.sqlite.prepare('SELECT count(*) n FROM thanh_documents').get()?.n).toBe(0);
  } finally { s.close(); }
});
it('retries a failed initializer without clearing existing storage', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    s.open.mockRejectedValueOnce(new Error('disk temporarily unavailable'));
    await expect(s.runtime.get(s.manager, s.transport)).rejects.toThrow('disk temporarily unavailable');
    const next = await s.runtime.get(s.manager, s.transport);
    await next.documents.importText('Still works', 'text');
    expect(await next.documents.list()).toHaveLength(1);
  } finally { s.close(); }
});
it('records the additive schema version and refuses to downgrade a newer local database', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    await s.runtime.get(s.manager, s.transport);
    expect(s.sqlite.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
    s.runtime.stop(); s.sqlite.exec('PRAGMA user_version=2');
    const newer = new LocalFeatureRuntime(async () => s.db, () => 'id');
    await expect(newer.get(s.manager, s.transport)).rejects.toThrow('LOCAL_SCHEMA_NEWER_THAN_APP');
    expect(s.sqlite.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
  } finally { s.close(); }
});
it('persists saved content through a real database close and fresh runtime initialization', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lens-local-test-')), path = join(directory, 'synthetic.db');
  let s = setup(path);
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    const feature = await s.runtime.get(s.manager, s.transport); await feature.documents.importText('Survives restart', 'synthetic text');
    s.close(); s = setup(path);
    await s.manager.login({ email: 'x', password: 'x' });
    const restored = await s.runtime.get(s.manager, s.transport);
    expect((await restored.documents.list())[0].name).toBe('Survives restart');
  } finally {
    s.close();
    // Exact synthetic files in the fresh test-only directory; never recurse into user storage.
    for (const file of [path, path + '-wal', path + '-shm']) if (existsSync(file)) unlinkSync(file);
    rmdirSync(directory);
  }
});
it('retains owner-scoped cloud references across remounts and erases only the acknowledged owner', async () => {
  const s = setup();
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    const a = await s.runtime.get(s.manager, s.transport);
    // Opaque payload is sufficient to prove actual SQLite scoping; the coordinator validates its domain fields.
    const ref = { requestId: 'request-a', snapshot: null, deleteRequested: true } as never;
    await s.runtime.references(a).put(ref);
    expect(await s.runtime.references(a).list()).toEqual([ref]);
    await s.manager.logout(); s.setOwner('owner-b'); await s.manager.login({ email: 'x', password: 'x' });
    const b = await s.runtime.get(s.manager, s.transport);
    await b.documents.importText('B survives', 'text');
    expect(await s.runtime.references(b).list()).toEqual([]);
    await s.runtime.deleteOwner(a.ownerId);
    expect(b.isCurrent()).toBe(true); expect(await b.documents.list()).toHaveLength(1);
    expect(s.sqlite.prepare('SELECT count(*) n FROM lens_cloud_refs').get()?.n).toBe(0);
  } finally { s.close(); }
});

it('retries external erasure on startup without blocking a different owner after an external failure', async () => {
  let unavailable = true;
  const external = jest.fn(async () => { if (unavailable) throw new Error('calendar metadata busy'); });
  const s = setup(':memory:', external);
  let restored: LocalFeatureRuntime | undefined;
  try {
    await s.manager.login({ email: 'x', password: 'x' });
    const a = await s.runtime.get(s.manager, s.transport); await a.documents.importText('Private A', 'A');
    await s.manager.logout();
    await expect(s.runtime.deleteOwner(a.ownerId)).rejects.toThrow('calendar metadata busy');
    expect(s.sqlite.prepare('SELECT owner_id FROM lens_local_cleanup').all()).toEqual([{ owner_id: 'owner-a' }]);
    expect(s.sqlite.prepare('SELECT * FROM thanh_documents').all()).toEqual([]);
    s.setOwner('owner-b'); await s.manager.login({ email: 'x', password: 'x' });
    restored = new LocalFeatureRuntime(async () => s.db, () => 'restored', external);
    const b = await restored.get(s.manager, s.transport); await b.documents.importText('Private B', 'B');
    await s.manager.logout(); s.setOwner('owner-a'); await s.manager.login({ email: 'x', password: 'x' });
    await expect(restored.get(s.manager, s.transport)).rejects.toThrow('ACCOUNT_LOCAL_CLEANUP_PENDING');
    restored.stop(); unavailable = false;
    restored = new LocalFeatureRuntime(async () => s.db, () => 'retry', external);
    await restored.get(s.manager, s.transport);
    expect(s.sqlite.prepare('SELECT * FROM lens_local_cleanup').all()).toEqual([]);
    expect(s.sqlite.prepare('SELECT owner_id FROM thanh_documents').all()).toEqual([{ owner_id: 'owner-b' }]);
  } finally { restored?.stop(); s.close(); }
});
