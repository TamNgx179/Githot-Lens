import { DatabaseSync } from 'node:sqlite';
import type { FeatureSqliteConnection } from '../storage/document-sqlite-store';
import { DOCUMENT_SCHEMA_V1, DocumentSqliteStore } from '../storage/document-sqlite-store';
import { CHAT_SCHEMA_V1, ChatSqliteStore } from '../../chat/storage/chat-sqlite-store';
import { DocumentService } from '../services/document-service';
import { DocumentProcessor, type NativeDocumentSource } from '../services/document-processor';
import type { DeviceState } from '../services/device-policy';
import { ChatService } from '../../chat/services/chat-service';
import { ChatRequestGate } from '../../chat/services/chat-policy';
import type { ChatConsent, ChatTransport, ChatTurn } from '../../chat/types/chat.types';

/** Real in-memory SQLite exercises SQL/CAS semantics without claiming Expo device evidence. */
export function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(DOCUMENT_SCHEMA_V1 + CHAT_SCHEMA_V1);
  const connection: FeatureSqliteConnection = {
    async runAsync(sql, ...parameters) {
      return { changes: Number(sqlite.prepare(sql).run(...parameters).changes) };
    },
    async getFirstAsync<T>(sql: string, ...parameters: (string | number | null)[]) {
      return (sqlite.prepare(sql).get(...parameters) as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, ...parameters: (string | number | null)[]) {
      return sqlite.prepare(sql).all(...parameters) as T[];
    },
  };
  return { sqlite, connection, close: () => sqlite.close() };
}

export function session(ownerId = 'owner-a') {
  let valid = true;
  return { ownerId, isCurrent: () => valid, invalidate: () => { valid = false; } };
}

export function documentFixture() {
  const db = database();
  const identity = session();
  let id = 0;
  const store = new DocumentSqliteStore(db.connection);
  const service = new DocumentService({ store, session: identity, createId: () => `doc-${++id}`, now: () => 1000 });
  return { ...db, identity, store, service };
}

export const healthyDevice: DeviceState = {
  totalRamBytes: 12_000_000_000, lowMemory: false, batteryPercent: 80,
  batterySaver: false, thermal: 'none', foreground: true,
};

export function nativeSource(pageCount = 3): NativeDocumentSource {
  return {
    inspect: jest.fn(async () => ({ kind: 'pdf' as const, sizeBytes: 100, pageCount, checksum: 'a'.repeat(64) })),
    extractPage: jest.fn(async (page: number) => ({ page, text: `Text on page ${page}`, method: 'text' as const })),
    release: jest.fn(async () => {}),
  };
}

export function processorFixture(sampleDevice = async () => ({ ...healthyDevice })) {
  const fixture = documentFixture();
  const processor = new DocumentProcessor({
    store: fixture.store, session: fixture.identity,
    createId: () => 'extracted', now: () => 1000, sampleDevice,
  });
  return { ...fixture, processor };
}

export function chatFixture(transport?: ChatTransport, gate = new ChatRequestGate()) {
  const db = database();
  const identity = session();
  let id = 0;
  const store = new ChatSqliteStore(db.connection);
  const stream: ChatTransport = transport ?? {
    async *stream() {
      yield { type: 'delta', text: 'Hello' };
      yield { type: 'complete' };
    },
  };
  const service = new ChatService({ store, session: identity, transport: stream, gate, createId: () => `chat-${++id}`, now: () => Date.now() });
  const consent = (conversationId: string, turn: ChatTurn): ChatConsent => ({
    id: 'consent-1', ownerId: identity.ownerId, conversationId,
    requestId: turn.requestId, prompt: turn.prompt, expiresAt: Date.now() + 120_000,
  });
  return { ...db, identity, store, service, consent, gate };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}
