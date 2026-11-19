import { ChatService } from '../features/chat/services/chat-service';
import { ChatRequestGate } from '../features/chat/services/chat-policy';
import { ChatSqliteStore, CHAT_SCHEMA_V1 } from '../features/chat/storage/chat-sqlite-store';
import type { ChatTransport } from '../features/chat/types/chat.types';
import { DocumentService } from '../features/documents/services/document-service';
import { DocumentSqliteStore, DOCUMENT_SCHEMA_V1, type FeatureSqliteConnection } from '../features/documents/storage/document-sqlite-store';
import type { SessionManager } from '../features/auth/services/session-manager';
import type { CloudReferences, CloudReference } from '../features/document-jobs/cloud-job-runtime';

export interface LocalDatabase extends FeatureSqliteConnection { execAsync(sql: string): Promise<void>; closeAsync?(): Promise<void> }
export type LocalFeatures = {
  ownerId: string; epoch: number; isCurrent(): boolean;
  chat: ChatService; documents: DocumentService; documentStore: DocumentSqliteStore;
  onStop(cancel: () => void): () => void;
};

/** One database and write lane per installation. Never recreate storage on initialization errors. */
export class LocalFeatureRuntime {
  private database: Promise<LocalDatabase> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private gate = new ChatRequestGate();
  private active: { epoch: number; ownerId: string; value: Promise<LocalFeatures>; stop(): void } | null = null;
  constructor(private readonly open: () => Promise<LocalDatabase>, private readonly id: () => string,
    private readonly cleanupExternal?: (ownerId: string) => Promise<void>) {}

  private db(): Promise<LocalDatabase> {
    if (!this.database) {
      const attempt = this.open().then(async db => {
        // One initializer owns additive V1 migrations before any feature can query the database.
        await db.execAsync('PRAGMA journal_mode=WAL;');
        const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
        if ((version?.user_version ?? 0) > 1) throw new Error('LOCAL_SCHEMA_NEWER_THAN_APP');
        if (!version?.user_version) {
          try { await db.execAsync('BEGIN IMMEDIATE;' + CHAT_SCHEMA_V1 + DOCUMENT_SCHEMA_V1 + `
          CREATE TABLE IF NOT EXISTS lens_local_cleanup(owner_id TEXT PRIMARY KEY);
          CREATE TABLE IF NOT EXISTS lens_cloud_refs(owner_id TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(owner_id, request_id));
          PRAGMA user_version=1; COMMIT;`); }
          catch (error) { await db.execAsync('ROLLBACK;').catch(() => undefined); await db.closeAsync?.(); throw error; }
        }
        await db.execAsync('CREATE TABLE IF NOT EXISTS lens_chat_projects (owner_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (owner_id, name));');
        const pending = await db.getAllAsync<{ owner_id: string }>('SELECT owner_id FROM lens_local_cleanup');
        for (const item of pending) await this.clean(db, item.owner_id).catch(() => undefined);
        return db;
      });
      this.database = attempt;
      void attempt.catch(() => { if (this.database === attempt) this.database = null; });
    }
    return this.database;
  }
  private write<T>(action: () => Promise<T>): Promise<T> {
    const result = this.writes.then(action, action);
    this.writes = result.catch(() => undefined);
    return result;
  }
  stop(): void { this.active?.stop(); this.active = null; }

  get(manager: SessionManager, transport: ChatTransport): Promise<LocalFeatures> {
    const epoch = manager.sessionEpoch;
    const ownerId = manager.getSnapshot().user?.id;
    if (this.active?.epoch === epoch && this.active.ownerId === ownerId) return this.active.value;
    this.stop();
    if (!ownerId) return Promise.reject(new Error('AUTH_REQUIRED'));
    let alive = true;
    const cancels = new Set<() => void>();
    const isCurrent = () => alive && manager.sessionEpoch === epoch && manager.getSnapshot().user?.id === ownerId;
    const check = () => { if (!isCurrent()) throw new Error('SESSION_CHANGED'); };
    const stop = () => { alive = false; cancels.forEach(cancel => cancel()); cancels.clear(); };
    const unsubscribe = manager.subscribe(() => { if (!isCurrent()) { stop(); unsubscribe(); } });
    cancels.add(unsubscribe);
    const value = this.db().then(async db => {
      check();
      if (await db.getFirstAsync('SELECT owner_id FROM lens_local_cleanup WHERE owner_id=?', ownerId)) throw new Error('ACCOUNT_LOCAL_CLEANUP_PENDING');
      const scoped: FeatureSqliteConnection = {
        runAsync: (sql, ...args) => this.write(async () => { check(); const result = await db.runAsync(sql, ...args); check(); return result; }),
        getFirstAsync: async <T>(sql: string, ...args: (string | number | null)[]) => { check(); const result = await db.getFirstAsync<T>(sql, ...args); check(); return result; },
        getAllAsync: async <T>(sql: string, ...args: (string | number | null)[]) => { check(); const result = await db.getAllAsync<T>(sql, ...args); check(); return result; },
      };
      const session = { ownerId, isCurrent };
      const chat = new ChatService({ store: new ChatSqliteStore(scoped), session, gate: this.gate, transport, createId: this.id, now: Date.now });
      const documentStore = new DocumentSqliteStore(scoped);
      const documents = new DocumentService({ store: documentStore, session, createId: this.id, now: Date.now });
      cancels.add(() => chat.cancel());
      await chat.recover(); await documents.recover(); check();
      return { ownerId, epoch, isCurrent, chat, documents, documentStore,
        onStop(cancel: () => void) { check(); cancels.add(cancel); return () => { cancels.delete(cancel); }; } };
    });
    this.active = { epoch, ownerId, value, stop };
    void value.catch(() => { if (this.active?.value === value) this.stop(); });
    return value;
  }
  /** Called only after server account deletion is acknowledged and session is invalidated. */
  async deleteOwner(ownerId: string): Promise<void> {
    if (this.active?.ownerId === ownerId) this.stop();
    await this.write(async () => {
      const db = await this.db();
      await db.runAsync('INSERT OR IGNORE INTO lens_local_cleanup(owner_id) VALUES (?)', ownerId);
      await this.clean(db, ownerId);
    });
  }
  private async clean(db: LocalDatabase, ownerId: string): Promise<void> {
    await db.runAsync('DELETE FROM thanh_conversations WHERE owner_id=?', ownerId);
    await db.runAsync('DELETE FROM lens_chat_projects WHERE owner_id=?', ownerId);
    await db.runAsync('DELETE FROM thanh_documents WHERE owner_id=?', ownerId);
    await db.runAsync('DELETE FROM lens_cloud_refs WHERE owner_id=?', ownerId);
    await this.cleanupExternal?.(ownerId);
    await db.runAsync('DELETE FROM lens_local_cleanup WHERE owner_id=?', ownerId);
  }
  references(session: { ownerId: string; isCurrent(): boolean }): CloudReferences {
    const check = () => { if (!session.isCurrent()) throw new Error('SESSION_CHANGED'); };
    return {
      list: async () => { check(); const rows = await (await this.db()).getAllAsync<{ payload: string }>('SELECT payload FROM lens_cloud_refs WHERE owner_id=?', session.ownerId);
        check(); return rows.map(row => JSON.parse(row.payload) as CloudReference); },
      put: ref => this.write(async () => { check(); await (await this.db()).runAsync('INSERT OR REPLACE INTO lens_cloud_refs(owner_id,request_id,payload) VALUES (?,?,?)', session.ownerId, ref.requestId, JSON.stringify(ref)); check(); }),
      remove: id => this.write(async () => { check(); await (await this.db()).runAsync('DELETE FROM lens_cloud_refs WHERE owner_id=? AND request_id=?', session.ownerId, id); check(); }),
    };
  }
}
