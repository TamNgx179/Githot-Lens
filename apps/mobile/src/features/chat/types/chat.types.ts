export type TurnStatus = 'queued' | 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'failed';

export interface ChatTurn {
  id: string;
  requestId: string;
  prompt: string;
  answer: string;
  status: TurnStatus;
  createdAt: number;
  errorCode?: string;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  turns: ChatTurn[];
}

/** History navigation does not load every answer into memory. */
export interface ConversationSummary {
  id: string;
  ownerId: string;
  title: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  latestStatus: TurnStatus | null;
}

export interface ChatStore {
  list(ownerId: string): Promise<ConversationSummary[]>;
  get(ownerId: string, id: string): Promise<Conversation | null>;
  insert(conversation: Conversation): Promise<void>;
  replace(conversation: Conversation, expectedRevision: number): Promise<boolean>;
  delete(ownerId: string, id: string): Promise<void>;
  deleteAll(ownerId: string): Promise<void>;
}

export interface ChatSession {
  ownerId: string;
  isCurrent(): boolean;
}

export interface ChatConsent {
  id: string;
  ownerId: string;
  conversationId: string;
  requestId: string;
  /** Exact prompt snapshot; changing a queued prompt requires a new consent. */
  prompt: string;
  expiresAt: number;
}

export type ChatStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'complete' };

/** Authenticated transport and provider eligibility are supplied by integration. */
export interface ChatTransport {
  stream(input: { conversationId: string; requestId: string; prompt: string; consentId: string }, signal: AbortSignal): AsyncIterable<ChatStreamEvent>;
}

export class ChatError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ChatError';
  }
}

export function cloneConversation(conversation: Conversation): Conversation {
  return { ...conversation, turns: conversation.turns.map((turn) => ({ ...turn })) };
}

export function requireChatSession(session: ChatSession): void {
  if (!session.ownerId || !session.isCurrent()) throw new ChatError('SESSION_CHANGED');
}
