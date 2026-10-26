import { DocumentSqliteStore } from '../storage/document-sqlite-store';
import { ChatSqliteStore } from '../../chat/storage/chat-sqlite-store';
import { database } from './fixtures';
import type { LocalDocument } from '../types/document.types';
import type { Conversation } from '../../chat/types/chat.types';

const document: LocalDocument = {
  id: 'doc-1', ownerId: 'owner-a', name: 'Synthetic text', kind: 'text', version: 1, revision: 1,
  status: 'ready', pages: [{ page: 1, text: 'text', method: 'text' }], pageCount: 1, nextPage: 2,
  createdAt: 1, updatedAt: 1,
};
const conversation: Conversation = {
  id: 'chat-1', ownerId: 'owner-a', title: 'Synthetic question', revision: 1,
  createdAt: 1, updatedAt: 1, turns: [],
};

describe('feature SQLite persistence on a real SQLite engine', () => {
  let db: ReturnType<typeof database>;
  let documents: DocumentSqliteStore;
  let chats: ChatSqliteStore;
  beforeEach(() => {
    db = database();
    documents = new DocumentSqliteStore(db.connection);
    chats = new ChatSqliteStore(db.connection);
  });
  afterEach(() => { db.close(); });

  it('round-trips documents and conversations', async () => {
    await documents.insert(document);
    await chats.insert(conversation);
    expect(await documents.get('owner-a', document.id)).toEqual(document);
    expect(await chats.get('owner-a', conversation.id)).toEqual(conversation);
  });

  it('rejects invalid saved page selections before storing the payload', async () => {
    for (const selection of [
      { version: 2, pages: [1] }, { version: 1, pages: [2] },
      { version: 1, pages: [1, 1] }, { version: 1, pages: [] },
    ]) {
      await expect(documents.insert({ ...document, savedPageSelection: selection })).rejects.toThrow('INVALID_PAGE_SELECTION');
    }
    expect(await documents.list('owner-a')).toEqual([]);
    await documents.insert({ ...document, savedPageSelection: { version: 1, pages: [1] } });
    expect((await documents.get('owner-a', document.id))?.savedPageSelection).toEqual({ version: 1, pages: [1] });
  });

  it('uses conditional revision updates and rejects stale writers', async () => {
    await documents.insert(document);
    await chats.insert(conversation);
    expect(await documents.replace({ ...document, revision: 2, version: 2 }, 1)).toBe(true);
    expect(await documents.replace({ ...document, revision: 2, name: 'stale' }, 1)).toBe(false);
    expect(await chats.replace({ ...conversation, revision: 2, title: 'new' }, 1)).toBe(true);
    expect(await chats.replace({ ...conversation, revision: 2, title: 'stale' }, 1)).toBe(false);
    expect((await documents.get('owner-a', document.id))?.name).toBe(document.name);
    expect((await chats.get('owner-a', conversation.id))?.title).toBe('new');
  });

  it('does not permit replacing a deleted row', async () => {
    await documents.insert(document);
    await chats.insert(conversation);
    await documents.delete('owner-a', document.id);
    await chats.delete('owner-a', conversation.id);
    expect(await documents.replace({ ...document, revision: 2 }, 1)).toBe(false);
    expect(await chats.replace({ ...conversation, revision: 2 }, 1)).toBe(false);
  });

  it('keeps equal IDs isolated by owner and deletes only the specified owner', async () => {
    await documents.insert(document);
    await documents.insert({ ...document, ownerId: 'owner-b', name: 'other' });
    await chats.insert(conversation);
    await chats.insert({ ...conversation, ownerId: 'owner-b' });
    await documents.deleteAll('owner-a');
    await chats.deleteAll('owner-a');
    expect(await documents.list('owner-a')).toEqual([]);
    expect(await chats.list('owner-a')).toEqual([]);
    expect(await documents.list('owner-b')).toHaveLength(1);
    expect(await chats.list('owner-b')).toHaveLength(1);
  });

  it('treats quotes and SQL-looking owner IDs as bound parameters', async () => {
    const ownerId = "'; DELETE FROM thanh_documents; --";
    await documents.insert({ ...document, ownerId });
    await documents.insert(document);
    await documents.deleteAll(ownerId);
    expect(await documents.get('owner-a', document.id)).toEqual(document);
  });

  it('fails closed on corrupted JSON, owner mismatch or revision mismatch', async () => {
    await documents.insert(document);
    await chats.insert(conversation);
    await db.connection.runAsync('UPDATE thanh_documents SET payload=?', '{invalid');
    await expect(documents.get('owner-a', document.id)).rejects.toThrow('CORRUPT_DOCUMENT');
    await db.connection.runAsync('UPDATE thanh_conversations SET payload=?', JSON.stringify({ ...conversation, ownerId: 'owner-b' }));
    await expect(chats.get('owner-a', conversation.id)).rejects.toThrow('CORRUPT_HISTORY');
    await db.connection.runAsync('UPDATE thanh_conversations SET payload=?', JSON.stringify({ ...conversation, revision: 2 }));
    await expect(chats.get('owner-a', conversation.id)).rejects.toThrow('CORRUPT_HISTORY');
  });

  it('rejects invalid revisions and incomplete documents marked ready', async () => {
    await expect(documents.replace({ ...document, revision: 3 }, 1)).rejects.toThrow('INVALID_REVISION');
    await expect(chats.replace({ ...conversation, revision: 3 }, 1)).rejects.toThrow('INVALID_REVISION');
    await expect(documents.insert({ ...document, pages: [] })).rejects.toThrow('INCOMPLETE_DOCUMENT');
  });

  it('orders recent records predictably and rejects duplicate inserts', async () => {
    await documents.insert(document);
    await documents.insert({ ...document, id: 'doc-2', updatedAt: 2 });
    expect((await documents.list('owner-a')).map((entry) => entry.id)).toEqual(['doc-2', 'doc-1']);
    await expect(documents.insert(document)).rejects.toThrow('DOCUMENT_SAVE_FAILED');
    await chats.insert(conversation);
    await expect(chats.insert(conversation)).rejects.toThrow('HISTORY_SAVE_FAILED');
  });
});
