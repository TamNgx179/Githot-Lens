import { ChatError, type ChatTurn } from '../types/chat.types';
import type { ChatService } from './chat-service';

export interface ChatQueueRunnerOptions {
  service: ChatService;
  /** Root-supplied reachability; "Wi-Fi connected" is not proof of Internet, so prefer a probe result. */
  isOnline(): boolean;
  /** AppState is 'active'. The runner never promises background sending (E-14). */
  isForeground(): boolean;
  now(): number;
  /** Recheck document/index/provider eligibility without granting new consent. */
  canSend?(turn: ChatTurn): Promise<boolean>;
  onResult?(result: QueueResult): void;
}

export type QueueResult =
  | { turnId: string; conversationId: string; outcome: 'sent' }
  | { turnId: string; conversationId: string; outcome: 'failed'; code: string }
  | { turnId: string; conversationId: string; outcome: 'approval_expired' };

/**
 * Foreground offline queue: sends queued turns that already carry explicit, unexpired consent.
 * Turns without approval stay local; nothing is sent implicitly (AC-04). Turns are processed one
 * at a time, failures are recorded once and never retried automatically (BR-08), and a session
 * change stops the run immediately.
 */
export class ChatQueueRunner {
  private running: Promise<QueueResult[]> | null = null;
  private stopped = false;

  constructor(private readonly options: ChatQueueRunnerOptions) {}

  /** Coalesces concurrent triggers (network regained + app resumed) into one pass. */
  run(): Promise<QueueResult[]> {
    if (!this.running) {
      this.running = this.pass().finally(() => { this.running = null; });
    }
    return this.running;
  }

  /** Called on logout/owner switch; an in-flight send is cancelled by the service owner. */
  stop(): void {
    this.stopped = true;
  }

  private ready(): boolean {
    return !this.stopped && this.options.isOnline() && this.options.isForeground() && !this.options.service.busy;
  }

  private async pass(): Promise<QueueResult[]> {
    const results: QueueResult[] = [];
    if (!this.ready()) return results;
    let summaries;
    try { summaries = await this.options.service.list(); }
    catch { return results; }
    // Oldest first, so the queue drains in the order questions were asked.
    const pending = summaries.filter((summary) => summary.latestStatus === 'queued').sort((a, b) => a.updatedAt - b.updatedAt);
    for (const summary of pending) {
      if (!this.ready()) break;
      let turn: ChatTurn | undefined;
      try {
        const conversation = await this.options.service.read(summary.id);
        turn = conversation.turns.find((candidate) => candidate.status === 'queued' && candidate.approval);
      } catch { break; }
      if (!turn?.approval) continue;
      const base = { turnId: turn.id, conversationId: summary.id };
      if (turn.approval.expiresAt <= this.options.now()) {
        try { await this.options.service.revokeApproval(summary.id, turn.id); } catch { break; }
        this.report(results, { ...base, outcome: 'approval_expired' });
        continue;
      }
      // An eligibility check that cannot complete (captive network, capabilities outage) means
      // "not ready yet", not a failed send; reporting it would repeat on every pass.
      let eligible = true;
      try { eligible = !this.options.canSend || await this.options.canSend(turn); }
      catch { break; }
      if (!eligible) continue;
      try {
        if (!this.ready()) break;
        // Approval may be withdrawn while eligibility/network checks are in flight.
        const latest = (await this.options.service.read(summary.id)).turns.find(candidate => candidate.id === turn!.id);
        if (!this.ready()) break;
        if (latest?.status !== 'queued' || latest.approval?.id !== turn.approval.id) continue;
        await this.options.service.send(summary.id, turn.id, turn.approval);
        this.report(results, { ...base, outcome: 'sent' });
      } catch (error) {
        const code = error instanceof ChatError ? error.code : 'STREAM_FAILED';
        this.report(results, { ...base, outcome: 'failed', code });
        // Session/consent problems affect every remaining turn; stop instead of failing each one.
        if (code === 'SESSION_CHANGED' || code === 'CHAT_BUSY' || code === 'AUTH_REQUIRED') break;
      }
    }
    return results;
  }

  private report(results: QueueResult[], result: QueueResult): void {
    results.push(result);
    try { this.options.onResult?.(result); } catch { /* Observer failure cannot change queue state. */ }
  }
}
