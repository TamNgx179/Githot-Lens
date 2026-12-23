import { Injectable } from '@nestjs/common';
import { ZaloBotConfig } from './zalo-bot.config.js';

/** `retry` only when Zalo says it did not accept the message; `unknown` is never sent again; `quota` is the monthly limit. */
export type ZaloDelivery = 'sent' | 'retry' | 'rejected' | 'unknown' | 'quota';
export type ZaloPoll = { state: 'updates'; updates: unknown[] } | { state: 'empty' | 'token-rejected' | 'failed' };

/** The bot token is part of the URL, so errors from fetch are discarded, never rethrown or logged. */
@Injectable()
export class ZaloBotTransport {
  private known: { names: string[]; until: number } | null = null;
  private loading: Promise<string[]> | null = null;
  constructor(private readonly config: ZaloBotConfig) {}

  /** `code` is Zalo's error code, 0 on success and 408 when time ran out; null means the outcome is unknown. */
  private async call(method: string, body: object, ms: number, stop?: AbortSignal): Promise<{ code: number | null; result?: any }> {
    if (!this.config.ready()) return { code: 401 };
    const timer = AbortSignal.timeout(ms);
    try {
      const response = await fetch(`https://bot-api.zaloplatforms.com/bot${this.config.token}/${method}`, { method: 'POST', redirect: 'error',
        signal: stop ? AbortSignal.any([timer, stop]) : timer, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const answer: any = await response.json().catch(() => null);
      if (response.ok && answer?.ok === true) return { code: 0, result: answer.result };
      const code = response.ok ? Number(answer?.error_code) : response.status;
      return { code: Number.isInteger(code) ? code : null };
    } catch { return { code: null }; }
  }

  async send(chatId: string, text: string): Promise<ZaloDelivery> {
    const { code } = await this.call('sendMessage', { chat_id: chatId, text: text.slice(0, 2000) }, 10_000);
    if (code === 0) return 'sent';
    if (code === 429) return 'quota';
    // Zalo documents 403 and 503 as temporary; every other code needs a person or a new message.
    return code === 403 || code === 503 ? 'retry' : code !== null && code >= 400 && code < 500 ? 'rejected' : 'unknown';
  }

  /** Names a mention may use. A failed lookup is tolerated and tried again later. */
  async names(): Promise<string[]> {
    const own = this.config.botName ? [this.config.botName] : [];
    if (!this.known || this.known.until <= Date.now()) {
      this.loading ??= this.call('getMe', {}, 5000).then(({ code, result }) => {
        const names = code === 0 ? [result?.display_name, result?.name, result?.account_name].filter((name): name is string => typeof name === 'string') : [];
        this.known = names.length || !this.known ? { names, until: Date.now() + (names.length ? 6 * 3600_000 : 5 * 60_000) } : { ...this.known, until: Date.now() + 5 * 60_000 };
        return names;
      }).finally(() => { this.loading = null; });
      // The webhook must answer fast, so a slow lookup only helps the next message.
      if (!this.known) await Promise.race([this.loading, new Promise(resolve => setTimeout(resolve, 2000).unref())]);
    }
    return [...own, ...(this.known?.names ?? [])].map(name => name.replace(/^@/, '').trim()).filter(name => name.length >= 3 && name.length <= 100);
  }

  /** Whether a webhook is registered; null when Zalo did not say. */
  async webhookSet(): Promise<boolean | null> {
    const { code, result } = await this.call('getWebhookInfo', {}, 10_000);
    return code === 0 ? !!result?.url : null;
  }
  async poll(seconds: number, stop: AbortSignal): Promise<ZaloPoll> {
    const { code, result } = await this.call('getUpdates', { timeout: String(seconds) }, (seconds + 10) * 1000, stop);
    if (code === 408) return { state: 'empty' };
    if (code !== 0) return { state: code === 401 ? 'token-rejected' : 'failed' };
    const updates = (Array.isArray(result) ? result : [result]).filter(item => item && typeof item === 'object' && Object.keys(item).length);
    return updates.length ? { state: 'updates', updates } : { state: 'empty' };
  }
}
