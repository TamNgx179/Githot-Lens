import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CalendarService } from '../calendar/calendar.service.js';
import type { WorkerTask } from '../calendar/worker-task.js';
import { ZaloBotConfig } from './zalo-bot.config.js';
import { ZaloBotService } from './zalo-bot.service.js';
import { ZaloBotStore } from './zalo-bot.store.js';
import { ZaloBotTransport } from './zalo-bot.transport.js';

export type ZaloPollerState = 'RUNNING' | 'WEBHOOK_SET' | 'TOKEN_REJECTED' | 'FAILED' | 'ANOTHER_POLLER';
const POLL_SECONDS = 20, LEASE_MS = 60_000;

/** Development only: fetches updates instead of receiving them, then uses the same path as the webhook. */
@Injectable()
export class ZaloBotPoller implements OnModuleInit, OnModuleDestroy, WorkerTask {
  readonly name = 'zalo.poll';
  state: ZaloPollerState | null = null;
  private readonly owner = randomUUID();
  private readonly stop = new AbortController();
  private running: Promise<void> | null = null;
  private nextAt = 0;
  constructor(private readonly config: ZaloBotConfig, private readonly store: ZaloBotStore, private readonly bot: ZaloBotService,
    private readonly transport: ZaloBotTransport, private readonly calendar: CalendarService) {}
  onModuleInit() {
    this.calendar.workerTasks.push(this);
    if (this.config.enabled && this.config.mode === 'polling' && this.config.production()) console.warn('ZALO_BOT_POLLING_REFUSED_IN_PRODUCTION');
  }
  async onModuleDestroy() { this.stop.abort(); await this.running; await this.store.releasePoller(this.owner).catch(() => undefined); }

  /** Called every second by the single worker; a long poll never holds up other work. */
  async dispatch() {
    if (this.config.mode !== 'polling' || !this.config.ready() || this.stop.signal.aborted || this.running || Date.now() < this.nextAt) return;
    this.running = this.turn().catch(() => this.pause('FAILED', 10_000)).finally(() => { this.running = null; });
  }
  async process() { /* Nothing is queued under this name. */ }
  /** For tests: resolves when the current request is done. */
  async idle() { await this.running; }

  private pause(state: ZaloPollerState, ms: number) { this.report(state); this.nextAt = Date.now() + ms; }
  private report(state: ZaloPollerState) { if (this.state !== state) { this.state = state; console.warn(`ZALO_BOT_POLLING_${state}`); } }

  private async turn() {
    if (!await this.store.holdPoller(this.owner, LEASE_MS)) return this.pause('ANOTHER_POLLER', 5000);
    // The owner removes a webhook; doing it here could silently take a deployed bot offline.
    if (this.state !== 'RUNNING' && await this.transport.webhookSet()) return this.pause('WEBHOOK_SET', 60_000);
    const poll = await this.transport.poll(POLL_SECONDS, this.stop.signal);
    if (this.stop.signal.aborted && poll.state !== 'updates') return;
    if (poll.state === 'token-rejected') return this.pause('TOKEN_REJECTED', 60_000);
    if (poll.state === 'failed') return this.pause('FAILED', 10_000);
    this.report('RUNNING');
    if (poll.state === 'updates') for (const update of poll.updates) {
      // Zalo does not hand out an update twice, so a short database problem is retried here.
      for (let attempt = 1; ; attempt++) {
        try { await this.bot.receive(update); break; }
        catch { if (attempt === 3) { console.warn('ZALO_BOT_UPDATE_LOST'); break; } await new Promise(resolve => setTimeout(resolve, attempt * 500)); }
      }
    }
  }
}
