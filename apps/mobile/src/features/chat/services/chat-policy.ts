import { utf8Bytes } from '../../documents/services/text-ingestion';
import { ChatError, type ChatConsent, type ChatHistoryMessage, type ChatRagSelection, type ChatSession, type ChatTurn } from '../types/chat.types';

export const CHAT_LIMITS = Object.freeze({
  promptChars: 12_000, promptBytes: 2 * 1024 * 1024, answerChars: 100_000, turnsPerConversation: 100,
  historyMessages: 12, historyChars: 12_000, historyBytes: 24_000,
  firstMs: 30_000, totalMs: 90_000, idleMs: 20_000,
});

function sameSelection(left?: ChatRagSelection, right?: ChatRagSelection): boolean {
  if (!left || !right) return left === right;
  return left.documentId === right.documentId && left.version === right.version && left.name === right.name &&
    left.pages?.length === right.pages?.length && (!left.pages || left.pages.every((page, index) => page === right.pages?.[index]));
}

/** Keep recent complete pairs only. Never replay a tool call, a partial response or another file's text. */
export function historySnapshot(turns: ChatTurn[], rag?: ChatRagSelection): ChatHistoryMessage[] {
  const history: ChatHistoryMessage[] = [];
  let chars = 0, bytes = 0;
  for (let i = turns.length - 1; i >= 0 && history.length < CHAT_LIMITS.historyMessages; i--) {
    const turn = turns[i];
    if (turn.status !== 'complete' || !sameSelection(turn.rag, rag)) continue;
    if (rag && (!rag.pages || turn.sourceStatus !== 'ok' || !turn.citations?.length)) continue;
    const answer = rag ? turn.answer.replace(/\[\[[A-Za-z0-9:_-]{1,80}\]\]/g, '').trim() : turn.answer;
    const text = answer.trim() ? answer : turn.toolProposals?.length ? 'Đã đề xuất bản nháp để xem lại.' : '';
    if (!text) continue;
    chars += turn.prompt.length + text.length;
    if (chars > CHAT_LIMITS.historyChars) break;
    bytes += utf8Bytes(turn.prompt) + utf8Bytes(text);
    if (bytes > CHAT_LIMITS.historyBytes) break;
    history.unshift({ role: 'user', text: turn.prompt }, { role: 'assistant', text });
  }
  return history;
}

export function validateHistory(history?: ChatHistoryMessage[]): void {
  if (history === undefined) return;
  if (!Array.isArray(history) || history.length % 2 || history.length > CHAT_LIMITS.historyMessages) throw new ChatError('INVALID_HISTORY');
  let chars = 0, bytes = 0;
  for (const [index, item] of history.entries()) {
    if (item?.role !== (index % 2 ? 'assistant' : 'user') || typeof item.text !== 'string' || !item.text.trim() || item.text.includes('\0')) {
      throw new ChatError('INVALID_HISTORY');
    }
    chars += item.text.length;
    bytes += utf8Bytes(item.text);
  }
  if (chars > CHAT_LIMITS.historyChars || bytes > CHAT_LIMITS.historyBytes) throw new ChatError('INVALID_HISTORY');
}

export function validatePrompt(prompt: string): void {
  if (!prompt.trim()) throw new ChatError('EMPTY_PROMPT');
  if (prompt.includes('\0')) throw new ChatError('INVALID_PROMPT');
  if (prompt.length > CHAT_LIMITS.promptChars || utf8Bytes(prompt) > CHAT_LIMITS.promptBytes) throw new ChatError('PROMPT_TOO_LONG');
}

export function validateConsent(
  consent: ChatConsent, session: ChatSession, conversationId: string, requestId: string, prompt: string, now: number, rag?: ChatRagSelection,
  history: ChatHistoryMessage[] = [],
): void {
  if (!consent.id || consent.ownerId !== session.ownerId || consent.conversationId !== conversationId ||
    consent.requestId !== requestId || consent.prompt !== prompt || !Number.isFinite(consent.expiresAt) || consent.expiresAt <= now) {
    throw new ChatError('CONSENT_REQUIRED');
  }
  if (!sameSelection(rag, consent.rag) || (consent.history?.length ?? 0) !== history.length ||
    history.some(({ role, text }, i) => consent.history?.[i]?.role !== role || consent.history[i].text !== text)) {
    throw new ChatError('CONSENT_REQUIRED');
  }
}

export function validateRagSelection(rag: ChatRagSelection | undefined): void {
  if (!rag) return;
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(rag.documentId) || !Number.isSafeInteger(rag.version) || rag.version < 1 ||
    (rag.name !== undefined && (typeof rag.name !== 'string' || rag.name.length > 200)) ||
    (rag.pages !== undefined && (!Array.isArray(rag.pages) || !rag.pages.length || rag.pages.some(page => !Number.isSafeInteger(page) || page < 1) ||
      new Set(rag.pages).size !== rag.pages.length))) {
    throw new ChatError('INVALID_RAG_SELECTION');
  }
}

/** One shared instance per installation; root injects it into all chat consumers. */
export class ChatRequestGate {
  private active = false;

  acquire(): () => void {
    if (this.active) throw new ChatError('CHAT_BUSY');
    this.active = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = false;
    };
  }
}
