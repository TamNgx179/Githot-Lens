import { DocumentSqliteStore } from '../storage/document-sqlite-store';
import { ChatSqliteStore } from '../../chat/storage/chat-sqlite-store';
import type { Conversation } from '../../chat/types/chat.types';
import type { LocalDocument } from '../types/document.types';
import { database } from './fixtures';

describe('bounded local storage and lightweight history navigation', () => {
  let db: ReturnType<typeof database>;
  beforeEach(() => { db = database(); });
  afterEach(() => { db.close(); });

  const document: LocalDocument = {
    id: 'one', ownerId: 'owner-a', name: 'Synthetic', kind: 'text', version: 1,
    revision: 1, status: 'ready', pages: [{ page: 1, text: 'text', method: 'text' }],
    pageCount: 1, nextPage: 2, createdAt: 1, updatedAt: 1,
  };
  const conversation: Conversation = {
    id: 'one', ownerId: 'owner-a', title: 'Synthetic', revision: 1,
    createdAt: 1, updatedAt: 1, turns: [],
  };

  it('returns only metadata when browsing history, then reads selected content explicitly', async () => {
    const store = new ChatSqliteStore(db.connection);
    await store.insert({ ...conversation, turns: [{ id: 'turn', requestId: 'request', prompt: 'Synthetic question', answer: 'x'.repeat(100_000), status: 'complete', createdAt: 1 }] });
    const summaries = await store.list('owner-a');
    expect(summaries[0]).toMatchObject({ id: 'one', turnCount: 1, latestStatus: 'complete' });
    expect('turns' in summaries[0]).toBe(false);
    expect(JSON.stringify(summaries).length).toBeLessThan(1000);
    expect((await store.get('owner-a', 'one'))?.turns[0].answer).toHaveLength(100_000);
  });

  it('enforces conversation capacity atomically per owner without truncating history', async () => {
    const store = new ChatSqliteStore(db.connection);
    for (let index = 0; index < 100; index += 1) await store.insert({ ...conversation, id: `conversation-${index}` });
    await expect(store.insert({ ...conversation, id: 'overflow' })).rejects.toThrow('LOCAL_HISTORY_LIMIT');
    expect(await store.list('owner-a')).toHaveLength(100);
    await expect(store.insert({ ...conversation, ownerId: 'owner-b' })).resolves.toBeUndefined();
    await store.delete('owner-a', 'conversation-0');
    await expect(store.insert({ ...conversation, id: 'replacement' })).resolves.toBeUndefined();
  });

  it('enforces document capacity without affecting another owner', async () => {
    const store = new DocumentSqliteStore(db.connection);
    for (let index = 0; index < 200; index += 1) await store.insert({ ...document, id: `document-${index}` });
    await expect(store.insert({ ...document, id: 'overflow' })).rejects.toThrow('LOCAL_DOCUMENT_LIMIT');
    expect(await store.list('owner-a')).toHaveLength(200);
    await expect(store.insert({ ...document, ownerId: 'owner-b' })).resolves.toBeUndefined();
  });

  it('round-trips the 50k limit even when JSON escaping expands its storage size', async () => {
    const store = new DocumentSqliteStore(db.connection);
    const text = 'x' + '\u0001'.repeat(49_999);
    await store.insert({ ...document, pages: [{ page: 1, text, method: 'text' }] });
    expect((await store.get('owner-a', 'one'))?.pages[0].text).toBe(text);
  });

  it('does not silently drop turns when the conversation JSON capacity is exhausted', async () => {
    const store = new ChatSqliteStore(db.connection);
    const turns = Array.from({ length: 25 }, (_, index) => ({ id: `t-${index}`, requestId: `r-${index}`, prompt: 'Synthetic prompt', answer: 'x'.repeat(100_000), status: 'complete' as const, createdAt: 1 }));
    await expect(store.insert({ ...conversation, turns })).rejects.toThrow('LOCAL_HISTORY_LIMIT');
    expect(await store.get('owner-a', 'one')).toBeNull();
  });

  it('rejects oversized document keys before committing an unreadable row', async () => {
    const store = new DocumentSqliteStore(db.connection);
    await expect(store.insert({ ...document, id: 'x'.repeat(201) })).rejects.toThrow('INVALID_DOCUMENT');
    expect(await store.list('owner-a')).toEqual([]);
  });
});
