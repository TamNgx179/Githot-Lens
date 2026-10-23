import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatService } from '../services/chat-service';
import { ChatRequestGate } from '../services/chat-policy';
import { CHAT_SCHEMA_V1, ChatSqliteStore } from '../storage/chat-sqlite-store';
import type { FeatureSqliteConnection } from '../../documents/storage/document-sqlite-store';
import { session } from '../../documents/tests/fixtures';

describe('durable, owner-scoped chat drafts', () => {
  let directory: string;
  let path: string;
  let sqlite: DatabaseSync;
  let identity: ReturnType<typeof session>;
  let service: ChatService;
  let store: ChatSqliteStore;
  let nextId: number;
  const transport = { stream: jest.fn(async function* () { yield { type: 'complete' as const }; }) };

  function open() {
    sqlite = new DatabaseSync(path);
    sqlite.exec(CHAT_SCHEMA_V1);
    const connection: FeatureSqliteConnection = {
      runAsync: async (sql, ...args) => ({ changes: Number(sqlite.prepare(sql).run(...args).changes) }),
      getFirstAsync: async <T>(sql: string, ...args: (string | number | null)[]) => (sqlite.prepare(sql).get(...args) as T | undefined) ?? null,
      getAllAsync: async <T>(sql: string, ...args: (string | number | null)[]) => sqlite.prepare(sql).all(...args) as T[],
    };
    store = new ChatSqliteStore(connection);
    service = new ChatService({ store, session: identity, transport, gate: new ChatRequestGate(), createId: () => `chat-${++nextId}`, now: () => 1000 });
  }
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'lens-chat-draft-')); path = join(directory, 'draft.sqlite');
    identity = session(); nextId = 0; transport.stream.mockClear(); open();
  });
  afterEach(() => { sqlite.close(); unlinkSync(path); rmdirSync(directory); });

  it('restores exact text and document binding after closing and reopening the SQLite database', async () => {
    const conversation = await service.create();
    const text = 'Bản nháp chưa gửi\n\nGiữ  khoảng trắng <script>literal</script>';
    await service.saveDraft(conversation.id, text, { documentId: 'document-synthetic', version: 3, name: 'Ghi chú' });
    sqlite.close(); open();
    const restored = await service.read(conversation.id);
    expect(restored.composerDraft).toEqual({ text, rag: { documentId: 'document-synthetic', version: 3, name: 'Ghi chú' }, savedAt: 1000 });
    expect(restored.turns).toHaveLength(0); expect(transport.stream).not.toHaveBeenCalled();
  });

  it('atomically consumes a saved draft only when the question is successfully queued', async () => {
    const conversation = await service.create();
    const saved = await service.saveDraft(conversation.id, 'Draft question');
    await service.queue(conversation.id, 'Draft question', undefined, saved.revision);
    const queued = await service.read(conversation.id);
    expect(queued.composerDraft).toBeUndefined(); expect(queued.turns[0].status).toBe('queued');
    expect(queued.turns[0].approval).toBeUndefined(); expect(transport.stream).not.toHaveBeenCalled();
  });

  it('preserves a newer saved draft when another writer uses an old revision to queue or save', async () => {
    const conversation = await service.create();
    const first = await service.saveDraft(conversation.id, 'First draft');
    const latest = await service.saveDraft(conversation.id, 'Latest draft', undefined, first.revision);
    await expect(service.queue(conversation.id, 'Outdated text', undefined, first.revision)).rejects.toThrow('CONVERSATION_CHANGED');
    await expect(service.saveDraft(conversation.id, 'Outdated text', undefined, first.revision)).rejects.toThrow('CONVERSATION_CHANGED');
    expect((await service.read(conversation.id)).composerDraft?.text).toBe(latest.composerDraft?.text);
    expect((await service.read(conversation.id)).turns).toHaveLength(0);
  });

  it('does not lose a saved draft when another question is already pending', async () => {
    const conversation = await service.create();
    await service.queue(conversation.id, 'Pending question');
    await service.saveDraft(conversation.id, 'Next question draft');
    await expect(service.queue(conversation.id, 'Next question draft')).rejects.toThrow('PENDING_TURN');
    expect((await service.read(conversation.id)).composerDraft?.text).toBe('Next question draft');
  });

  it('discards drafts locally without deleting existing turns or contacting the provider', async () => {
    const conversation = await service.create();
    await service.queue(conversation.id, 'Existing question');
    const saved = await service.saveDraft(conversation.id, 'Remove this draft');
    await service.discardDraft(conversation.id, saved.revision);
    const restored = await service.read(conversation.id);
    expect(restored.composerDraft).toBeUndefined(); expect(restored.turns).toHaveLength(1);
    expect(transport.stream).not.toHaveBeenCalled();
  });

  it('isolates saved drafts by owner and removes them with conversation/account cleanup', async () => {
    const conversation = await service.create(); await service.saveDraft(conversation.id, 'Owner A draft');
    expect(await store.get('owner-b', conversation.id)).toBeNull();
    await service.delete(conversation.id); expect(await store.get(identity.ownerId, conversation.id)).toBeNull();
    const another = await service.create(); await service.saveDraft(another.id, 'Other draft');
    await service.deleteAll(); expect(await store.list(identity.ownerId)).toEqual([]);
  });

  it('refuses writes from an invalidated session and rejects invalid or oversized drafts', async () => {
    const conversation = await service.create();
    await expect(service.saveDraft(conversation.id, 'x'.repeat(12_001))).rejects.toThrow('PROMPT_TOO_LONG');
    await expect(service.saveDraft(conversation.id, '\0')).rejects.toThrow('INVALID_PROMPT');
    identity.invalidate(); await expect(service.saveDraft(conversation.id, 'Late draft')).rejects.toThrow('SESSION_CHANGED');
    expect((await store.get('owner-a', conversation.id))?.composerDraft).toBeUndefined();
  });
});
