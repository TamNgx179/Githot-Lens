import {
  ChatError,
  cloneConversation,
  requireChatSession,
  type ChatConsent,
  type ChatSession,
  type ChatStore,
  type ChatTransport,
  type ChatTurn,
  type Conversation,
  type ConversationSummary,
} from '../types/chat.types';
import { CHAT_LIMITS, ChatRequestGate, validateConsent, validatePrompt } from './chat-policy';
import { abortableStream } from './abortable-stream';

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
  private active: AbortController | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly options: ChatServiceOptions) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  cancel(): void {
    this.active?.abort();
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

  async queue(conversationId: string, prompt: string): Promise<ChatTurn> {
    validatePrompt(prompt);
    const conversation = await this.read(conversationId);
    if (conversation.turns.length >= CHAT_LIMITS.turnsPerConversation) throw new ChatError('HISTORY_LIMIT');
    if (conversation.turns.some((turn) => turn.status === 'queued' || turn.status === 'streaming')) throw new ChatError('PENDING_TURN');
    const turn: ChatTurn = {
      id: this.options.createId(), requestId: this.options.createId(), prompt,
      answer: '', status: 'queued', createdAt: this.options.now(),
    };
    if (!turn.id || !turn.requestId) throw new ChatError('INVALID_REQUEST_ID');
    await this.commit(conversation, {
      turns: [...conversation.turns, turn], title: conversation.title || prompt.trim().slice(0, 80),
    });
    return { ...turn };
  }

  async send(conversationId: string, turnId: string, consent: ChatConsent): Promise<Conversation> {
    if (this.active) throw new ChatError('CHAT_BUSY');
    const release = this.options.gate.acquire();
    const controller = new AbortController();
    this.active = controller;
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
      validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, this.options.now());
      this.check(controller.signal);
      conversation = await this.updateTurn(conversation, turnId, { status: 'streaming' });
      started = true;
      this.check(controller.signal);
      firstTimer = setTimeout(() => timeout('FIRST_RESPONSE_TIMEOUT'), CHAT_LIMITS.firstMs);
      totalTimer = setTimeout(() => timeout('TOTAL_TIMEOUT'), CHAT_LIMITS.totalMs);
      let answer = '';
      let completed = false;
      const iterator = this.options.transport.stream({ conversationId, requestId: turn.requestId, prompt: turn.prompt, consentId: consent.id }, controller.signal);
      for await (const event of abortableStream(iterator, controller.signal)) {
        this.check(controller.signal);
        // Revocation/expiration is rechecked while receiving, not only before send.
        validateConsent(consent, this.options.session, conversationId, turn.requestId, turn.prompt, this.options.now());
        if (completed) throw new ChatError('INVALID_STREAM');
        if (!event || typeof event !== 'object') throw new ChatError('INVALID_STREAM');
        if (event.type === 'delta') {
          if (typeof event.text !== 'string' || event.text.includes('\0')) throw new ChatError('INVALID_STREAM');
          if (!event.text) continue;
          clearTimeout(firstTimer);
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => timeout('STREAM_IDLE_TIMEOUT'), CHAT_LIMITS.idleMs);
          answer += event.text;
          if (answer.length > CHAT_LIMITS.answerChars) throw new ChatError('ANSWER_TOO_LONG');
          conversation = await this.updateTurn(conversation, turnId, { answer });
        } else if (event.type === 'complete') {
          completed = true;
          clearTimeout(firstTimer);
          clearTimeout(idleTimer);
        } else throw new ChatError('INVALID_STREAM');
      }
      this.check(controller.signal);
      if (!completed) throw new ChatError('STREAM_INTERRUPTED');
      conversation = await this.updateTurn(conversation, turnId, { status: 'complete' });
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

  async cancelQueued(conversationId: string, turnId: string): Promise<void> {
    const conversation = await this.read(conversationId);
    const turn = conversation.turns.find((candidate) => candidate.id === turnId);
    if (!turn || turn.status !== 'queued') throw new ChatError('TURN_NOT_PENDING');
    await this.updateTurn(conversation, turnId, { status: 'cancelled' });
  }

  async delete(id: string): Promise<void> {
    this.check();
    this.cancel();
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
      if (summary.latestStatus !== 'streaming') continue;
      const conversation = await this.read(summary.id);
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
