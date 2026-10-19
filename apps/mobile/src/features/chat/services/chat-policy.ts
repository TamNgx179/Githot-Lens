import { utf8Bytes } from '../../documents/services/text-ingestion';
import { ChatError, type ChatConsent, type ChatRagSelection, type ChatSession } from '../types/chat.types';

export const CHAT_LIMITS = Object.freeze({ promptChars: 12_000, promptBytes: 2 * 1024 * 1024, answerChars: 100_000, turnsPerConversation: 100, firstMs: 30_000, totalMs: 90_000, idleMs: 20_000 });

export function validatePrompt(prompt: string): void {
  if (!prompt.trim()) throw new ChatError('EMPTY_PROMPT');
  if (prompt.includes('\0')) throw new ChatError('INVALID_PROMPT');
  if (prompt.length > CHAT_LIMITS.promptChars || utf8Bytes(prompt) > CHAT_LIMITS.promptBytes) throw new ChatError('PROMPT_TOO_LONG');
}

export function validateConsent(
  consent: ChatConsent, session: ChatSession, conversationId: string, requestId: string, prompt: string, now: number, rag?: ChatRagSelection,
): void {
  if (!consent.id || consent.ownerId !== session.ownerId || consent.conversationId !== conversationId ||
    consent.requestId !== requestId || consent.prompt !== prompt || !Number.isFinite(consent.expiresAt) || consent.expiresAt <= now) {
    throw new ChatError('CONSENT_REQUIRED');
  }
  // A document question needs consent for exactly that document version, and plain chat must not carry one.
  if ((rag?.documentId ?? null) !== (consent.rag?.documentId ?? null) || (rag?.version ?? null) !== (consent.rag?.version ?? null)) {
    throw new ChatError('CONSENT_REQUIRED');
  }
}

export function validateRagSelection(rag: ChatRagSelection | undefined): void {
  if (!rag) return;
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(rag.documentId) || !Number.isSafeInteger(rag.version) || rag.version < 1) {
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
