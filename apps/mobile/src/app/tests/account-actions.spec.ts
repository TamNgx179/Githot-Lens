import { DatabaseSync } from 'node:sqlite';
import { LocalFeatureRuntime, type LocalDatabase } from '../local-feature-runtime';
import { createAccountActions } from '../account-actions';
import { createAuthApi } from '../../features/auth/api/auth.api';
import { AuthFailure, SessionManager } from '../../features/auth/services/session-manager';
import { AccountCleanupError } from '../../features/profile/services/delete-account';
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
function setup() {
  const sql = new DatabaseSync(':memory:');
  const db: LocalDatabase = { execAsync: async text => { sql.exec(text); },
    runAsync: async (text, ...params) => ({ changes: Number(sql.prepare(text).run(...params).changes) }),
    getFirstAsync: async <T>(text: string, ...params: (string | number | null)[]) => (sql.prepare(text).get(...params) as T) ?? null,
    getAllAsync: async <T>(text: string, ...params: (string | number | null)[]) => sql.prepare(text).all(...params) as T[],
  };
  let owner = 'owner-a', saved: string | null = null, number = 0;
  const events: string[] = [], requests: { method: string; path: string; body: any }[] = [];
  const storage = { get: async () => saved, set: async (value: string) => { saved = value; }, clear: jest.fn(async () => { saved = null; }) };
  const token = () => ({ accessToken: 'synthetic-access-'+owner, refreshToken: 'synthetic-refresh-'+owner, expiresIn: 300,
    user: { id: owner, email: owner+'@example.invalid', roles: ['user'], emailVerified: true } });
  let deletion: () => Promise<unknown> = async () => { events.push('server'); return { ok: true }; };
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname, method = init?.method ?? 'GET';
    requests.push({ path, method, body: init?.body ? JSON.parse(init.body as string) : undefined });
    if (path === '/v1/users/me' && method === 'DELETE') return { ok: true, json: deletion } as Response;
    if (path === '/v1/auth/logout') { events.push('revoke'); return { ok: true, json: async () => ({ ok: true }) } as Response; }
    return { ok: true, json: async () => token() } as Response;
  });
  const api = createAuthApi('https://synthetic.example.invalid'), manager = new SessionManager(storage, api);
  const runtime = new LocalFeatureRuntime(async () => db, () => 'synthetic-'+(++number));
  const cleanup = jest.fn(async (id: string) => { events.push('cleanup:'+id); await runtime.deleteOwner(id); });
  const actions = createAccountActions(manager, api, cleanup), notice = jest.fn(() => { events.push('notice'); });
  const transport = { async *stream() { yield { type: 'complete' as const }; } };
  const login = async (id = 'owner-a') => { owner = id; await manager.login({ email: 'synthetic', password: 'synthetic' }); return runtime.get(manager, transport); };
  return { sql, db, api, manager, runtime, actions, cleanup, notice, events, requests, storage, fetch, login, transport,
    setDeletion: (value: () => Promise<unknown>) => { deletion = value; },
    close() { runtime.stop(); sql.close(); fetch.mockRestore(); } };
}
const input = { hasPassword: true, currentPassword: 'synthetic-proof' };
it('carries a pending server receipt through acknowledgement without delaying old-owner local cleanup', async () => {
  const s=setup();try{
    const a=await s.login();await a.documents.importText('Private','Tiếng Việt');
    const receipt={id:'a'.repeat(64),state:'pending'};s.setDeletion(async()=>({ok:true,cleanup:receipt}));
    await expect(s.actions.deleteAccount(input,s.notice)).resolves.toMatchObject({serverConfirmed:true,serverCleanup:receipt,localDataCleared:true});
    expect(s.notice).toHaveBeenCalledWith(receipt);expect(s.manager.getSnapshot().user).toBeNull();
    expect(s.sql.prepare('SELECT * FROM thanh_documents').all()).toEqual([]);
  }finally{s.close();}
});
it('composes real API/session/SQLite, announces once before logout and erases only the confirmed owner', async () => {
  const s = setup(); try {
    const a = await s.login(); const stop = jest.fn(); a.onStop(stop);
    await a.documents.importText('A', 'private A');
    const chat = await a.chat.create(); await a.chat.queue(chat.id, 'local question');
    await s.runtime.references(a).put({ requestId: 'ref-a' } as never);
    await s.manager.logout(); const b = await s.login('owner-b'); await b.documents.importText('B', 'private B');
    await s.manager.logout(); const current = await s.login(); const stopped = jest.fn(); current.onStop(stopped);
    s.sql.exec("CREATE TABLE installation_settings(value TEXT); INSERT INTO installation_settings VALUES('timezone kept');");
    s.events.length = 0;
    await expect(s.actions.deleteAccount(input, s.notice)).resolves.toMatchObject({ serverConfirmed: true, stale: false, sessionCleared: true, localDataCleared: true });
    expect(s.events).toEqual(['server','notice','revoke','cleanup:owner-a']); expect(s.notice).toHaveBeenCalledTimes(1);
    expect(stopped).toHaveBeenCalledTimes(1); expect(current.isCurrent()).toBe(false); expect(s.manager.getSnapshot().status).toBe('signed-out');
    expect(s.sql.prepare("SELECT count(*) n FROM thanh_documents WHERE owner_id='owner-a'").get()?.n).toBe(0);
    expect(s.sql.prepare("SELECT count(*) n FROM thanh_conversations WHERE owner_id='owner-a'").get()?.n).toBe(0);
    expect(s.sql.prepare('SELECT count(*) n FROM lens_cloud_refs').get()?.n).toBe(0);
    expect(s.sql.prepare("SELECT count(*) n FROM thanh_documents WHERE owner_id='owner-b'").get()?.n).toBe(1);
    expect(s.sql.prepare('SELECT value FROM installation_settings').get()?.value).toBe('timezone kept');
    expect(s.requests.filter(r=>r.method==='DELETE')).toEqual([{ path:'/v1/users/me',method:'DELETE',body:{} }]);
  } finally { s.close(); }
});
it.each(['network', 'rejected', 'malformed'] as const)('preserves session/documents and never retries after %s deletion', async failure => {
  const s=setup();try {
    const a=await s.login(); await a.documents.importText('A','keep');
    s.setDeletion(async()=>{ if(failure==='malformed')return { accepted:true }; throw failure==='rejected' ? new AuthFailure(403,'REAUTH_REQUIRED') : new Error('synthetic network'); });
    await expect(s.actions.deleteAccount(input,s.notice)).rejects.toBeTruthy();
    expect(s.notice).not.toHaveBeenCalled(); expect(s.cleanup).not.toHaveBeenCalled(); expect(a.isCurrent()).toBe(true);
    expect(await a.documents.list()).toHaveLength(1); expect(s.manager.getSnapshot().status).toBe('signed-in');
    expect(s.requests.filter(r=>r.method==='DELETE')).toHaveLength(1);
  }finally{s.close();}
});
it('attempts actual owner erasure even if secure-storage clearing fails after server confirmation',async()=>{
  const s=setup();try{ const a=await s.login();await a.documents.importText('A','erase');
    s.storage.clear.mockRejectedValueOnce(new Error('synthetic secure storage'));
    const error=await s.actions.deleteAccount(input,s.notice).catch(e=>e);
    expect(error).toBeInstanceOf(AccountCleanupError);expect(error.outcome).toMatchObject({serverConfirmed:true,sessionCleared:false,localDataCleared:true});
    expect(error.canReport()).toBe(true);expect(s.notice).toHaveBeenCalledTimes(1);expect(s.cleanup).toHaveBeenCalledWith('owner-a');
    expect(s.sql.prepare('SELECT count(*) n FROM thanh_documents').get()?.n).toBe(0);
    await s.manager.logout();await s.login('owner-b');expect(error.canReport()).toBe(false);
  }finally{s.close();}
});
it('retains a real failed cleanup journal and recovers it on fresh runtime initialization without erasing B',async()=>{
  const s=setup();let fresh:LocalFeatureRuntime|undefined;try{
    let a=await s.login();await a.documents.importText('A','erase');
    await s.manager.logout();let b=await s.login('owner-b');await b.documents.importText('B','keep');await s.manager.logout();a=await s.login();
    s.sql.exec("CREATE TEMP TRIGGER fail_erasure BEFORE DELETE ON thanh_documents BEGIN SELECT RAISE(FAIL,'synthetic disk error'); END;");
    const error=await s.actions.deleteAccount(input,s.notice).catch(e=>e);
    expect(error).toBeInstanceOf(AccountCleanupError);expect(error.outcome).toMatchObject({serverConfirmed:true,localDataCleared:false,sessionCleared:true});
    expect(s.sql.prepare('SELECT owner_id FROM lens_local_cleanup').get()?.owner_id).toBe('owner-a');
    expect(s.requests.filter(r=>r.method==='DELETE')).toHaveLength(1);
    s.sql.exec('DROP TRIGGER fail_erasure');await s.login('owner-b');
    fresh=new LocalFeatureRuntime(async()=>s.db,()=> 'fresh');const restored=await fresh.get(s.manager,s.transport);
    expect((await restored.documents.list()).map(d=>d.name)).toEqual(['B']);
    expect(s.sql.prepare('SELECT count(*) n FROM lens_local_cleanup').get()?.n).toBe(0);
    expect(s.sql.prepare("SELECT count(*) n FROM thanh_documents WHERE owner_id='owner-a'").get()?.n).toBe(0);
  }finally{fresh?.stop();s.close();}
});
it.each(['owner-b','owner-a'])('late acknowledged response cannot logout/notify a newer %s session',async nextOwner=>{
  const s=setup();try{
    const a=await s.login();await a.documents.importText('A','old');
    const gate=deferred<unknown>(),entered=deferred<void>();s.setDeletion(async()=>{entered.resolve();return gate.promise;});
    const pending=s.actions.deleteAccount(input,s.notice).catch(e=>e);await entered.promise;
    await s.manager.logout();const b=await s.login(nextOwner);await b.documents.importText('New session','keep');
    const epoch=s.manager.sessionEpoch;gate.resolve({ok:true});const result=await pending;
    expect(s.manager.sessionEpoch).toBe(epoch);expect(s.manager.getSnapshot().user?.id).toBe(nextOwner);expect(s.notice).not.toHaveBeenCalled();
    expect(b.isCurrent()).toBe(true);
    if(nextOwner==='owner-b') {expect(result).toMatchObject({serverConfirmed:true,stale:true,localDataCleared:true});expect((await b.documents.list()).map(d=>d.name)).toEqual(['New session']);}
    else {expect(result).toBeInstanceOf(AccountCleanupError);expect(result.canReport()).toBe(false);expect(s.cleanup).not.toHaveBeenCalled();expect(await b.documents.list()).toHaveLength(2);}
  }finally{s.close();}
});
it('reports incomplete cleanup when the journal cannot be persisted, without claiming restart recovery',async()=>{
  const s=setup();try{
    const a=await s.login();await a.documents.importText('A','not yet erased');
    s.sql.exec("CREATE TEMP TRIGGER fail_marker BEFORE INSERT ON lens_local_cleanup BEGIN SELECT RAISE(FAIL,'synthetic journal error'); END;");
    const error=await s.actions.deleteAccount(input,s.notice).catch(e=>e);
    expect(error).toBeInstanceOf(AccountCleanupError);expect(error.outcome).toMatchObject({serverConfirmed:true,localDataCleared:false});
    expect(s.sql.prepare('SELECT count(*) n FROM lens_local_cleanup').get()?.n).toBe(0);
    expect(s.sql.prepare('SELECT count(*) n FROM thanh_documents').get()?.n).toBe(1);
    expect(s.requests.filter(r=>r.method==='DELETE')).toHaveLength(1);
  }finally{s.close();}
});
it('shares an in-progress lock between callers and releases it after a failed request',async()=>{
  const s=setup();try{await s.login();const gate=deferred<unknown>(),entered=deferred<void>();s.setDeletion(async()=>{entered.resolve();return gate.promise;});
    const first=s.actions.deleteAccount(input,s.notice).catch(e=>e);await entered.promise;
    await expect(s.actions.deleteAccount(input,s.notice)).rejects.toMatchObject({code:'ACCOUNT_ACTION_IN_PROGRESS'});
    gate.resolve({ok:false});await first;s.setDeletion(async()=>({ok:true}));await s.actions.deleteAccount(input,s.notice);
    expect(s.requests.filter(r=>r.method==='DELETE')).toHaveLength(2);expect(s.notice).toHaveBeenCalledTimes(1);
  }finally{s.close();}
});
it.each(['owner-b','owner-a'])('late rejected response is stale for a newer %s session',async nextOwner=>{
  const s=setup();try{
    await s.login();const gate=deferred<void>(),entered=deferred<void>();
    s.setDeletion(async()=>{entered.resolve();await gate.promise;throw new AuthFailure(403,'REAUTH_REQUIRED');});
    const pending=s.actions.deleteAccount(input,s.notice).catch(e=>e);await entered.promise;
    await s.manager.logout();await s.login(nextOwner);const epoch=s.manager.sessionEpoch;
    gate.resolve();expect((await pending).message).toBe('SESSION_CHANGED');
    expect(s.manager.sessionEpoch).toBe(epoch);expect(s.manager.getSnapshot().user?.id).toBe(nextOwner);
    expect(s.notice).not.toHaveBeenCalled();expect(s.cleanup).not.toHaveBeenCalled();
  }finally{s.close();}
});
it('a presentation exception does not prevent confirmed erasure',async()=>{
  const s=setup();try{await s.login();await expect(s.actions.deleteAccount(input,()=>{throw new Error('synthetic rendering');})).resolves.toMatchObject({serverConfirmed:true,localDataCleared:true});expect(s.cleanup).toHaveBeenCalledTimes(1);}finally{s.close();}
});
it('uses one refresh after explicit401 without relaxing session checks or adding mutation retries',async()=>{
  const s=setup();try{await s.login();let attempt=0;s.setDeletion(async()=>{if(++attempt===1)throw new AuthFailure(401,'SESSION_EXPIRED');return {ok:true};});
    await s.actions.deleteAccount(input,s.notice);expect(attempt).toBe(2);expect(s.requests.filter(r=>r.path==='/v1/auth/refresh')).toHaveLength(1);expect(s.notice).toHaveBeenCalledTimes(1);expect(s.cleanup).toHaveBeenCalledTimes(1);
  }finally{s.close();}
});
