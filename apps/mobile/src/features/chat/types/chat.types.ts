export type TurnStatus = 'queued' | 'streaming' | 'complete' | 'interrupted' | 'cancelled' | 'failed';

/** One selected local document version a question is asked against. */
export interface ChatRagSelection {
  documentId: string;
  version: number;
  /** Local display and consent metadata. Never serialized to the chat API. */
  name?: string;
  pages?: readonly number[];
}

export type ChatHistoryMessage = { role: 'user' | 'assistant'; text: string };

export interface ChatSourceRef {
  chunkId: string;
  page: number;
}

/** A model proposal kept for the owning feature to review; chat never executes it. */
export interface ChatToolProposal {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatTurn {
  id: string;
  requestId: string;
  prompt: string;
  history?: ChatHistoryMessage[];
  answer: string;
  status: TurnStatus;
  createdAt: number;
  errorCode?: string;
  rag?: ChatRagSelection;
  /** Retrieval result for this turn only; citations must be a subset of `sources`. */
  sourceStatus?: 'ok' | 'insufficient_sources';
  sources?: ChatSourceRef[];
  citations?: ChatSourceRef[];
  toolProposals?: ChatToolProposal[];
  model?: string;
  /**
   * Explicit consent captured while offline so the foreground queue may send this exact turn
   * later. Local only; cleared when sending starts or the turn is cancelled.
   */
  approval?: ChatConsent;
}

export interface ChatComposerDraft {
  text: string;
  rag?: ChatRagSelection;
  savedAt: number;
}

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  pinned?: boolean;
  project?: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  turns: ChatTurn[];
  /** Local-only, explicitly saved composer content. Never queued or consented automatically. */
  composerDraft?: ChatComposerDraft;
}

/** History navigation does not load every answer into memory. */
export interface ConversationSummary {
  id: string;
  ownerId: string;
  title: string;
  pinned?: boolean;
  project?: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  latestStatus: TurnStatus | null;
}

export interface ChatStore {
  listProjects?(ownerId: string): Promise<string[]>;
  createProject?(ownerId: string, name: string): Promise<void>;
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
  history?: ChatHistoryMessage[];
  /** Local approval is valid only for the signed-in runtime that captured it. */
  approvalSession?: string;
  /** Provider shown at consent. A mismatch blocks sending, never selects a backend. */
  providerId?: string;
  expiresAt: number;
  /** Document version shown in the disclosure; must equal the turn's RAG selection. */
  rag?: ChatRagSelection;
  /** Disclosure text version the user accepted; required by the HTTP transport. */
  disclosureVersion?: string;
  /** Missing means private: unknown content is never treated as demo data (E-68). */
  dataClass?: 'demo' | 'private';
}

export type ChatStreamEvent =
  | { type: 'accepted'; model: string }
  | { type: 'sources'; status: 'ok' | 'insufficient_sources'; documentId: string; version: number; sources: ChatSourceRef[] }
  | { type: 'delta'; text: string }
  | ({ type: 'tool_call' } & ChatToolProposal)
  | { type: 'complete'; finishReason?: string; citations?: ChatSourceRef[] };

export interface ChatTransportInput {
  conversationId: string;
  requestId: string;
  prompt: string;
  history?: ChatHistoryMessage[];
  consentId: string;
  providerId?: string;
  disclosureVersion?: string;
  dataClass: 'demo' | 'private';
  rag?: ChatRagSelection;
}

/** Authenticated transport and provider eligibility are supplied by integration. */
export interface ChatTransport {
  stream(input: ChatTransportInput, signal: AbortSignal): AsyncIterable<ChatStreamEvent>;
}

export class ChatError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ChatError';
  }
}

export function cloneSelection(selection: ChatRagSelection): ChatRagSelection {
  return { ...selection, ...(selection.pages ? { pages: [...selection.pages] } : {}) };
}

export function cloneConsent(consent: ChatConsent): ChatConsent {
  return { ...consent,
    ...(consent.rag ? { rag: cloneSelection(consent.rag) } : {}),
    ...(consent.history ? { history: consent.history.map(message => ({ ...message })) } : {}),
  };
}

export function cloneConversation(conversation: Conversation): Conversation {
  return {
    ...conversation,
    ...(conversation.composerDraft ? { composerDraft: {
      ...conversation.composerDraft,
      ...(conversation.composerDraft.rag ? { rag: cloneSelection(conversation.composerDraft.rag) } : {}),
    } } : {}),
    turns: conversation.turns.map((turn) => ({
      ...turn,
      ...(turn.rag ? { rag: cloneSelection(turn.rag) } : {}),
      ...(turn.history ? { history: turn.history.map(message => ({ ...message })) } : {}),
      ...(turn.sources ? { sources: turn.sources.map((source) => ({ ...source })) } : {}),
      ...(turn.citations ? { citations: turn.citations.map((source) => ({ ...source })) } : {}),
      ...(turn.toolProposals ? { toolProposals: turn.toolProposals.map((call) => ({ ...call, arguments: { ...call.arguments } })) } : {}),
      ...(turn.approval ? { approval: cloneConsent(turn.approval) } : {}),
    })),
  };
}

export function requireChatSession(session: ChatSession): void {
  if (!session.ownerId || !session.isCurrent()) throw new ChatError('SESSION_CHANGED');
}
