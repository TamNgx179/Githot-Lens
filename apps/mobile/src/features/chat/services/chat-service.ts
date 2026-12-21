import {
  ChatError,
  cloneConsent,
  cloneConversation,
  cloneSelection,
  requireChatSession,
  type ChatConsent,
  type ChatRagSelection,
  type ChatSession,
  type ChatSourceRef,
  type ChatStore,
  type ChatToolProposal,
  type ChatTransport,
  type ChatTurn,
  type Conversation,
  type ConversationSummary,
} from '../types/chat.types';
import { CHAT_LIMITS, ChatRequestGate, historySnapshot, validateConsent, validatePrompt, validateRagSelection } from './chat-policy';
import { abortableStream } from './abortable-stream';

const CHUNK_ID = /^[A-Za-z0-9:_-]{1,80}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

function validSourceRefs(value: unknown): ChatSourceRef[] {
  if (!Array.isArray(value) || value.length > 5) throw new ChatError('INVALID_STREAM');
  const seen = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new ChatError('INVALID_STREAM');
    const { chunkId, page } = item as Record<string, unknown>;
    if (typeof chunkId !== 'string' || !CHUNK_ID.test(chunkId) || seen.has(chunkId) || !Number.isInteger(page) || (page as number) < 1) {
      throw new ChatError('INVALID_STREAM');
    }
    seen.add(chunkId);
    return { chunkId, page: page as number };
  });
}

function isToolProposal(value: { callId?: unknown; name?: unknown; arguments?: unknown }): boolean {
  return typeof value.callId === 'string' && value.callId.length > 0 && value.callId.length <= 120 &&
    typeof value.name === 'string' && TOOL_NAME.test(value.name) &&
    !!value.arguments && typeof value.arguments === 'object' && !Array.isArray(value.arguments);
}

export interface ChatServiceOptions {
  store: ChatStore;
  session: ChatSession;
  transport: ChatTransport;
  gate: ChatRequestGate;
  createId(): string;
  now(): number;
}

/** Persist before send. Partial or unknown sends are never automatically replayed. */
export class ChatService {
  private active: { controller: AbortController; conversationId: string } | null = null;
  private listeners = new Set<() => void>();
  private approvalSession?: string;

  constructor(private readonly options: ChatServiceOptions) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /**
   * Stops the in-flight answer. With a conversation ID, only a stream for that conversation is
   * stopped, so deleting one chat cannot cut off a queued send running for another.
   */
  cancel(conversationId?: string): void {
    if (conversationId !== undefined && this.active?.conversationId !== conversationId) return;
    this.active?.controller.abort();
  }

  /** Conversation whose answer is streaming now, if any. */
  get activeConversationId(): string | null {
    return this.active?.conversationId ?? null;
  }

  async list(): Promise<ConversationSummary[]> {
    this.check();
    const conversations = await this.options.store.list(this.options.session.ownerId);
    this.check();
    return conversations.filter((conversation) => conversation.ownerId === this.options.session.ownerId).map((conversation) => ({ ...conversation }));
  }

  async read(id: string): Promise<Conversation> {
    this.check();
    const conversation = await this.options.store.get(this.options.session.ownerId, id);
    this.check();
    if (!conversation || conversation.ownerId !== this.options.session.ownerId) throw new ChatError('CONVERSATION_NOT_FOUND');
    return cloneConversation(conversation);
  }

  async create(): Promise<Conversation> {
    this.check();
    const now = this.options.now();
    const conversation: Conversation = {
      id: this.options.createId(), ownerId: this.options.session.ownerId,
      title: '', turns: [], revision: 1, createdAt: now, updatedAt: now,
    };
    if (!conversation.id) throw new ChatError('INVALID_CONVERSATION_ID');
    await this.options.store.insert(conversation);
    this.check();
    this.emit();
    return cloneConversation(conversation);
  }

  /** Saving a composer never grants consent, creates a request ID or calls a provider. */
  async saveDraft(conversationId: string, text: string, rag?: ChatRagSelection, expectedRevision?: number): Promise<Conversation> {
    validatePrompt(text);
    if (rag?.name !== undefined && (typeof rag.name !== 'string' || rag.name.length > 200)) throw new ChatError('INVALID_DRAFT');
    validateRagSelection(rag);
    rag = rag ? cloneSelection(rag) : undefined;
    const conversation = await this.read(conversationId);
    if (expectedRevision !== undefined && conversation.revision !== expectedRevision) throw new ChatError('CONVERSATION_CHANGED');
    if (conversation.turns.some((turn) => turn.status === 'streaming')) throw new ChatError('CHAT_BUSY');
    return this.commit(conversation, { composerDraft: { text, ...(rag ? { rag: { ...rag } } : {}), savedAt: this.options.now() }, title: conversation.title || text.trim().slice(0, 80) });
  }

  async discardDraft(conversationId: string, expectedRevision?: number): Promise<void> {
    const conversation = await this.read(conversationId);
    if (expectedRevision !== undefined && conversation.revision !== expectedRevision) throw new ChatError('CONVERSATION_CHANGED');
    if (conversation.turns.some((turn) => turn.status === 'streaming')) throw new ChatError('CHAT_BUSY');
    if (conversation.composerDraft) await this.commit(conversation, { composerDraft: undefined });
  }

  /** `rag` binds the question to one local document version; it is fixed for the life of the turn. */
  async queue(conversationId: string, prompt: string, rag?: ChatRagSelection, expectedRevision?: number, displayPrompt = prompt): Promise<ChatTurn> {
    validatePrompt(prompt);
    validateRagSelection(rag);
    rag = rag ? cloneSelection(rag) : undefined;
    const conversation = await this.read(conversationId);
    if (expectedRevision !== undefined && conversation.revision !== expectedRevision) throw new ChatError('CONVERSATION_CHANGED');
    if (conversation.turns.length >= CHAT_LIMITS.turnsPerConversation) throw new ChatError('HISTORY_LIMIT');
    if (conversation.turns.some((turn) => turn.status === 'queued' || turn.status === 'streaming')) throw new ChatError('PENDING_TURN');
    const turn: ChatTurn = {
      id: this.options.createId(), requestId: this.options.createId(), prompt,
      answer: '', status: 'queued', createdAt: this.options.now(),
      history: historySnapshot(conversation.turns, rag),
      ...(rag ? { rag } : {}),
    };
    if (!turn.id || !turn.requestId) throw new ChatError('INVALID_REQUEST_ID');
    await this.commit(conversation, {
      turns: [...conversation.turns, turn], title: conversation.title || displayPrompt.trim().slice(0, 80), composerDraft: undefined,
    });
    return cloneConversation({ ...conversation, turns: [turn] }).turns[0];
  }

  async send(conversationId: string, turnId: string, consent: ChatConsent): Promise<Conversation> {
    if (this.active) throw new ChatError('CHAT_BUSY');
    const release = this.options.gate.acquire();
    const controller = new AbortController();
    this.active = { controller, conversationId };
    let conversation: Conversation | undefined;
    let turn: ChatTurn | undefined;
    let timeoutCode: string | undefined;
    let started = false;
    let firstTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let totalTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = (code: string) => { timeoutCode = code; controller.abort(); };
    try {
      conversation = await this.read(conversationId);
      turn = conversation.turns.find((candidate) => candidate.id === turnId);
      if (!turn || turn.status !== 'queued') throw new ChatError('TURN_NOT_PENDING');
      const rag = turn.rag;
      if (consent.approvalSession !== undefined && (consent.approvalSession !== this.approvalSession ||
        turn.approval?.id !== consent.id || turn.approval.approvalSession !== consent.approvalSession ||
        turn.approval.disclosureVersion !== consent.disclosureVersion || turn.approval.dataClass !== consent.dataClass ||
        turn.approval.providerId !== consent.providerId || turn.approval.expiresAt !== consent.expiresAt)) {
        throw new ChatError('CONSENT_REQUIRED');
      }
      validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, this.options.now(), rag, turn.history);
      this.check(controller.signal);
      // Streaming turns cannot be replayed. Release the duplicate snapshot from local storage.
      conversation = await this.updateTurn(conversation, turnId, { status: 'streaming', approval: undefined, history: undefined });
      started = true;
      this.check(controller.signal);
      validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, this.options.now(), rag, turn.history);
      firstTimer = setTimeout(() => timeout('FIRST_RESPONSE_TIMEOUT'), CHAT_LIMITS.firstMs);
      totalTimer = setTimeout(() => timeout('TOTAL_TIMEOUT'), CHAT_LIMITS.totalMs);
      let answer = '';
      let completed = false;
      let sources: ChatSourceRef[] | undefined;
      let citations: ChatSourceRef[] = [];
      const proposals: ChatToolProposal[] = [];
      const iterator = this.options.transport.stream({
        conversationId, requestId: turn.requestId, prompt: turn.prompt, consentId: consent.id,
        dataClass: consent.dataClass ?? 'private',
        ...(consent.providerId ? { providerId: consent.providerId } : {}),
        ...(consent.disclosureVersion ? { disclosureVersion: consent.disclosureVersion } : {}),
        ...(turn.history?.length ? { history: turn.history.map(({ role, text }) => ({ role, text })) } : {}),
        ...(rag ? { rag: { documentId: rag.documentId, version: rag.version } } : {}),
      }, controller.signal);
      for await (const event of abortableStream(iterator, controller.signal)) {
        this.check(controller.signal);
        // Expiry gates starting the send only; an accepted stream may outlive the approval window
        // (totalMs > consent lifetime). Scope (owner/turn/prompt/RAG) is still rechecked per event.
        validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, Number.NEGATIVE_INFINITY, rag, turn.history);
        if (completed) throw new ChatError('INVALID_STREAM');
        if (!event || typeof event !== 'object') throw new ChatError('INVALID_STREAM');
        if (event.type === 'accepted') {
          if (typeof event.model !== 'string' || event.model.length > 120) throw new ChatError('INVALID_STREAM');
          conversation = await this.updateTurn(conversation, turnId, { model: event.model });
        } else if (event.type === 'sources') {
          // Sources arrive once, before any answer text, and only for the selected version.
          if (!rag || sources || answer || event.documentId !== rag.documentId || event.version !== rag.version) throw new ChatError('INVALID_STREAM');
          if (event.status !== 'ok' && event.status !== 'insufficient_sources') throw new ChatError('INVALID_STREAM');
          sources = validSourceRefs(event.sources);
          if ((event.status === 'insufficient_sources') !== (sources.length === 0) ||
            (rag.pages && sources.some(source => !rag.pages!.includes(source.page)))) throw new ChatError('INVALID_STREAM');
          conversation = await this.updateTurn(conversation, turnId, { sourceStatus: event.status, sources });
        } else if (event.type === 'tool_call') {
          // Proposals are only persisted with a complete answer; a broken stream drops them (E-15).
          if (rag || proposals.length >= 5 || !isToolProposal(event)) throw new ChatError('INVALID_STREAM');
          proposals.push({ callId: event.callId, name: event.name, arguments: { ...event.arguments } });
        } else if (event.type === 'delta') {
          if (rag && !sources?.length) throw new ChatError('INVALID_STREAM');
          if (typeof event.text !== 'string' || event.text.includes('\0')) throw new ChatError('INVALID_STREAM');
          if (!event.text) continue;
          clearTimeout(firstTimer);
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => timeout('STREAM_IDLE_TIMEOUT'), CHAT_LIMITS.idleMs);
          answer += event.text;
          if (answer.length > CHAT_LIMITS.answerChars) throw new ChatError('ANSWER_TOO_LONG');
          conversation = await this.updateTurn(conversation, turnId, { answer });
        } else if (event.type === 'complete') {
          if (rag && !sources) throw new ChatError('INVALID_STREAM');
          completed = true;
          clearTimeout(firstTimer);
          clearTimeout(idleTimer);
          // A finished answer must not become TOTAL_TIMEOUT while the transport unwinds.
          clearTimeout(totalTimer);
          // Defence in depth: keep only citations that belong to this turn's retrieved sources (BR-26).
          const allowed = new Map((sources ?? []).map(({ chunkId, page }) => [chunkId, page]));
          citations = validSourceRefs(event.citations ?? []).filter(({ chunkId, page }) => allowed.get(chunkId) === page);
        } else throw new ChatError('INVALID_STREAM');
      }
      this.check(controller.signal);
      if (!completed) throw new ChatError('STREAM_INTERRUPTED');
      conversation = await this.updateTurn(conversation, turnId, {
        status: 'complete',
        ...(rag ? { citations } : {}),
        ...(proposals.length ? { toolProposals: proposals } : {}),
      });
      return cloneConversation(conversation);
    } catch (error) {
      const code = timeoutCode ?? (error instanceof ChatError ? error.code : controller.signal.aborted ? 'CANCELLED' : 'STREAM_FAILED');
      if (started && conversation && turn && this.options.session.isCurrent() && code !== 'CONVERSATION_CHANGED') {
        const savedTurn = conversation.turns.find((candidate) => candidate.id === turn!.id);
        try {
          await this.updateTurn(conversation, turn.id, {
            status: code === 'CANCELLED' ? 'cancelled' : savedTurn?.answer ? 'interrupted' : 'failed', errorCode: code,
          });
        } catch { /* Deletion/session invalidation wins over delayed completion. */ }
      }
      throw new ChatError(code);
    } finally {
      clearTimeout(firstTimer);
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      controller.abort();
      this.active = null;
      release();
    }
  }

  /**
   * The user's explicit retry of the latest question that never got an answer: the same question
   * goes out again in place (fresh request ID, current history), like resending a failed message.
   * Earlier turns are never replayed, and sending still requires a new consent (BR-08).
   */
  async retry(conversationId: string, turnId: string): Promise<ChatTurn> {
    const conversation = await this.read(conversationId);
    const last = conversation.turns.at(-1);
    if (!last || last.id !== turnId || !['failed', 'interrupted', 'cancelled'].includes(last.status)) throw new ChatError('TURN_NOT_RETRYABLE');
    const earlier = conversation.turns.slice(0, -1);
    const rag = last.rag ? cloneSelection(last.rag) : undefined;
    const turn: ChatTurn = {
      id: last.id, requestId: this.options.createId(), prompt: last.prompt, answer: '', status: 'queued',
      createdAt: this.options.now(), history: historySnapshot(earlier, rag), ...(rag ? { rag } : {}),
    };
    if (!turn.requestId) throw new ChatError('INVALID_REQUEST_ID');
    await this.commit(conversation, { turns: [...earlier, turn] });
    return cloneConversation({ ...conversation, turns: [turn] }).turns[0];
  }

  async cancelQueued(conversationId: string, turnId: string): Promise<void> {
    const conversation = await this.read(conversationId);
    const turn = conversation.turns.find((candidate) => candidate.id === turnId);
    if (!turn || turn.status !== 'queued') throw new ChatError('TURN_NOT_PENDING');
    await this.updateTurn(conversation, turnId, { status: 'cancelled', approval: undefined, history: undefined });
  }

  /**
   * Stores explicit consent for a queued turn so ChatQueueRunner can send it once online.
   * The snapshot is validated now and again at send time; expiry or any change requires new consent.
   */
  async approve(conversationId: string, turnId: string, consent: ChatConsent): Promise<void> {
    const conversation = await this.read(conversationId);
    const turn = conversation.turns.find((candidate) => candidate.id === turnId);
    if (!turn || turn.status !== 'queued') throw new ChatError('TURN_NOT_PENDING');
    validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, this.options.now(), turn.rag, turn.history);
    this.approvalSession ??= this.options.createId();
    await this.updateTurn(conversation, turnId, { approval: { ...cloneConsent(consent), approvalSession: this.approvalSession } });
  }

  /** Withdraws a stored approval; the turn stays queued locally. */
  async revokeApproval(conversationId: string, turnId: string): Promise<void> {
    const conversation = await this.read(conversationId);
    const turn = conversation.turns.find((candidate) => candidate.id === turnId);
    if (!turn || turn.status !== 'queued') throw new ChatError('TURN_NOT_PENDING');
    if (turn.approval) await this.updateTurn(conversation, turnId, { approval: undefined });
  }

  get busy(): boolean {
    return this.active !== null;
  }

  async listProjects(): Promise<string[]> {
    this.check();
    const projects = await this.options.store.listProjects?.(this.options.session.ownerId) ?? [];
    this.check();
    return projects;
  }

  async createProject(value: string): Promise<void> {
    this.check();
    const name = value.trim();
    if (!name || name.length > 60) throw new ChatError('INVALID_HISTORY_PROJECT');
    if (!this.options.store.createProject) throw new ChatError('HISTORY_SAVE_FAILED');
    await this.options.store.createProject(this.options.session.ownerId, name);
    this.check();
    this.emit();
  }

  async organize(id: string, change: { title: string } | { pinned: boolean } | { project: string | null }): Promise<void> {
    const conversation = await this.read(id);
    if ('title' in change) {
      const title = change.title.trim();
      if (!title || title.length > 80) throw new ChatError('INVALID_HISTORY_TITLE');
      await this.commit(conversation, { title });
    } else if ('project' in change) {
      const project = change.project?.trim();
      if (change.project !== null && (!project || project.length > 60)) throw new ChatError('INVALID_HISTORY_PROJECT');
      await this.commit(conversation, { project });
    } else {
      await this.commit(conversation, { pinned: change.pinned });
    }
  }

  async delete(id: string): Promise<void> {
    this.check();
    this.cancel(id);
    await this.options.store.delete(this.options.session.ownerId, id);
    this.check();
    this.emit();
  }

  async deleteAll(): Promise<void> {
    this.check();
    this.cancel();
    await this.options.store.deleteAll(this.options.session.ownerId);
    this.check();
    this.emit();
  }

  async recover(): Promise<number> {
    let count = 0;
    for (const summary of await this.list()) {
      if (summary.latestStatus !== 'streaming' && summary.latestStatus !== 'queued') continue;
      const conversation = await this.read(summary.id);
      if (summary.latestStatus === 'queued') {
        const queued = conversation.turns.find(turn => turn.status === 'queued');
        if (queued?.approval && (!this.approvalSession || queued.approval.approvalSession !== this.approvalSession)) {
          await this.revokeApproval(conversation.id, queued.id);
        }
        continue;
      }
      if (!conversation.turns.some((turn) => turn.status === 'streaming')) continue;
      await this.commit(conversation, {
        turns: conversation.turns.map((turn) => turn.status === 'streaming' ? { ...turn, status: 'interrupted', errorCode: 'PROCESS_INTERRUPTED' } : turn),
      });
      count += 1;
    }
    return count;
  }

  private check(signal?: AbortSignal): void {
    requireChatSession(this.options.session);
    if (signal?.aborted) throw new ChatError('CANCELLED');
  }

  private async updateTurn(conversation: Conversation, id: string, change: Partial<ChatTurn>): Promise<Conversation> {
    return this.commit(conversation, { turns: conversation.turns.map((turn) => turn.id === id ? { ...turn, ...change } : turn) });
  }

  private async commit(conversation: Conversation, change: Partial<Conversation>): Promise<Conversation> {
    this.check();
    const next = { ...conversation, ...change, revision: conversation.revision + 1, updatedAt: this.options.now() };
    if (!await this.options.store.replace(next, conversation.revision)) throw new ChatError('CONVERSATION_CHANGED');
    this.check();
    this.emit();
    return next;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* Observer failure cannot change persistence/send status. */ }
    }
  }
}
