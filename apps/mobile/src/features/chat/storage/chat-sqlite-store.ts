import type { FeatureSqliteConnection } from '../../documents/storage/document-sqlite-store';
import { ChatError, type ChatStore, type Conversation, type ConversationSummary } from '../types/chat.types';
import { CHAT_LIMITS, validateHistory, validatePrompt, validateRagSelection } from '../services/chat-policy';

export const CHAT_SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS thanh_conversations (
  owner_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  title TEXT NOT NULL,
  turn_count INTEGER NOT NULL,
  latest_status TEXT,
  payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS thanh_conversations_recent
  ON thanh_conversations(owner_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS lens_chat_projects (
  owner_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (owner_id, name)
);
`;

type Row = { payload: string; revision: number };
const MAX_CONVERSATIONS = 100;
const MAX_PAYLOAD_CHARS = 2_000_000;

export class ChatSqliteStore implements ChatStore {
  constructor(private readonly db: FeatureSqliteConnection) {}

  async listProjects(ownerId: string): Promise<string[]> {
    const rows = await this.db.getAllAsync<{ name: string }>('SELECT name FROM lens_chat_projects WHERE owner_id=? ORDER BY name', ownerId);
    return rows.map(row => row.name);
  }

  async createProject(ownerId: string, name: string): Promise<void> {
    await this.db.runAsync('INSERT OR IGNORE INTO lens_chat_projects(owner_id, name) VALUES (?,?)', ownerId, name);
  }

  async list(ownerId: string): Promise<ConversationSummary[]> {
    const rows = await this.db.getAllAsync<Omit<ConversationSummary, 'pinned' | 'project'> & { pinned: number | null; project: string | null }>(
      "SELECT conversation_id AS id, owner_id AS ownerId, title, revision, created_at AS createdAt, updated_at AS updatedAt, turn_count AS turnCount, latest_status AS latestStatus, json_extract(payload,'$.pinned') AS pinned, json_extract(payload,'$.project') AS project FROM thanh_conversations WHERE owner_id=? ORDER BY updated_at DESC, conversation_id LIMIT ?",
      ownerId, MAX_CONVERSATIONS + 1,
    );
    if (rows.length > MAX_CONVERSATIONS) throw new ChatError('LOCAL_HISTORY_LIMIT');
    for (const row of rows) {
      if (row.ownerId !== ownerId || !row.id || typeof row.title !== 'string' || row.title.length > 80 ||
        !Number.isSafeInteger(row.turnCount) || row.turnCount < 0 || row.turnCount > CHAT_LIMITS.turnsPerConversation ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 || !Number.isFinite(row.createdAt) || !Number.isFinite(row.updatedAt) ||
        (row.latestStatus !== null && !['queued', 'streaming', 'complete', 'interrupted', 'cancelled', 'failed'].includes(row.latestStatus))) {
        throw new ChatError('CORRUPT_HISTORY');
      }
    }
    return rows.map(({ pinned, project, ...summary }) => ({ ...summary, pinned: pinned === 1, project: project ?? undefined }));
  }

  async get(ownerId: string, id: string): Promise<Conversation | null> {
    const row = await this.db.getFirstAsync<Row>(
      'SELECT payload, revision FROM thanh_conversations WHERE owner_id=? AND conversation_id=?', ownerId, id,
    );
    const conversation = row ? this.decode(row, ownerId) : null;
    if (conversation && conversation.id !== id) throw new ChatError('CORRUPT_HISTORY');
    return conversation;
  }

  async insert(conversation: Conversation): Promise<void> {
    const payload = this.encode(conversation);
    try {
      const result = await this.db.runAsync(
        'INSERT INTO thanh_conversations(owner_id, conversation_id, revision, updated_at, created_at, title, turn_count, latest_status, payload) SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM thanh_conversations WHERE owner_id=?) < ?',
        conversation.ownerId, conversation.id, conversation.revision, conversation.updatedAt, conversation.createdAt,
        conversation.title, conversation.turns.length, conversation.turns.at(-1)?.status ?? null, payload, conversation.ownerId, MAX_CONVERSATIONS,
      );
      if (result.changes !== 1) throw new ChatError('LOCAL_HISTORY_LIMIT');
    } catch (error) {
      throw error instanceof ChatError ? error : new ChatError('HISTORY_SAVE_FAILED');
    }
  }

  async replace(conversation: Conversation, expectedRevision: number): Promise<boolean> {
    if (!Number.isSafeInteger(expectedRevision) || conversation.revision !== expectedRevision + 1) throw new ChatError('INVALID_REVISION');
    const payload = this.encode(conversation);
    const result = await this.db.runAsync(
      'UPDATE thanh_conversations SET revision=?, updated_at=?, title=?, turn_count=?, latest_status=?, payload=? WHERE owner_id=? AND conversation_id=? AND revision=?',
      conversation.revision, conversation.updatedAt, conversation.title, conversation.turns.length,
      conversation.turns.at(-1)?.status ?? null, payload, conversation.ownerId, conversation.id, expectedRevision,
    );
    return result.changes === 1;
  }

  async delete(ownerId: string, id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM thanh_conversations WHERE owner_id=? AND conversation_id=?', ownerId, id);
  }

  async deleteAll(ownerId: string): Promise<void> {
    await this.db.runAsync('DELETE FROM thanh_conversations WHERE owner_id=?', ownerId);
    await this.db.runAsync('DELETE FROM lens_chat_projects WHERE owner_id=?', ownerId);
  }

  private encode(conversation: Conversation): string {
    this.validate(conversation, conversation.ownerId);
    const payload = JSON.stringify(conversation);
    if (payload.length > MAX_PAYLOAD_CHARS) throw new ChatError('LOCAL_HISTORY_LIMIT');
    return payload;
  }

  private decode(row: Row, ownerId: string): Conversation {
    try {
      if (typeof row.payload !== 'string' || row.payload.length > MAX_PAYLOAD_CHARS) throw new Error();
      const conversation = JSON.parse(row.payload) as Conversation;
      this.validate(conversation, ownerId);
      if (conversation.revision !== row.revision) throw new Error();
      return conversation;
    } catch { throw new ChatError('CORRUPT_HISTORY'); }
  }

  private validate(conversation: Conversation, ownerId: string): void {
    if (!conversation || !ownerId || conversation.ownerId !== ownerId || typeof conversation.id !== 'string' || !conversation.id ||
      typeof conversation.title !== 'string' || conversation.title.length > 80 ||
      (conversation.pinned !== undefined && typeof conversation.pinned !== 'boolean') ||
      (conversation.project !== undefined && (typeof conversation.project !== 'string' || !conversation.project.trim() || conversation.project.length > 60)) ||
      !Number.isSafeInteger(conversation.revision) || conversation.revision < 1 ||
      !Number.isFinite(conversation.createdAt) || !Number.isFinite(conversation.updatedAt) ||
      !Array.isArray(conversation.turns) || conversation.turns.length > CHAT_LIMITS.turnsPerConversation) throw new ChatError('INVALID_HISTORY');
    const turnIds = new Set<string>();
    if (conversation.composerDraft !== undefined) {
      const draft = conversation.composerDraft;
      if (!draft || typeof draft.text !== 'string' || !Number.isFinite(draft.savedAt)) throw new ChatError('INVALID_HISTORY');
      validatePrompt(draft.text);
      validateRagSelection(draft.rag);
      if (draft.rag?.name !== undefined && (typeof draft.rag.name !== 'string' || draft.rag.name.length > 200)) throw new ChatError('INVALID_HISTORY');
    }
    const requestIds = new Set<string>();
    for (const turn of conversation.turns) {
      if (!turn || typeof turn.id !== 'string' || !turn.id || turnIds.has(turn.id) ||
        typeof turn.requestId !== 'string' || !turn.requestId || requestIds.has(turn.requestId) ||
        typeof turn.prompt !== 'string' || typeof turn.answer !== 'string' || turn.answer.length > CHAT_LIMITS.answerChars ||
        !Number.isFinite(turn.createdAt) || !['queued', 'streaming', 'complete', 'interrupted', 'cancelled', 'failed'].includes(turn.status)) {
        throw new ChatError('INVALID_HISTORY');
      }
      validatePrompt(turn.prompt);
      validateRagSelection(turn.rag);
      validateHistory(turn.history);
      if (turn.approval) {
        validateHistory(turn.approval.history);
        validateRagSelection(turn.approval.rag);
      }
      turnIds.add(turn.id);
      requestIds.add(turn.requestId);
    }
  }
}
