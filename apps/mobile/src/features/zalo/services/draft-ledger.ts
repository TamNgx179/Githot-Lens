export type LedgerState = 'review' | 'saving' | 'saved' | 'failed';
type Entry = { requestId: string; state: LedgerState; expiresAt: number };
type Storage = { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void>; deleteItemAsync(key: string): Promise<void> };

const DAY = 86_400_000;
/** Remembers, per Lens account, which Zalo drafts were already sent to a calendar. Holds IDs only, no event text.
 * Records are kept until the server confirms removal or the draft has expired. */
export class DraftLedger {
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private readonly key: string;
  constructor(owner: string, private readonly storage: Storage) { this.key = 'lens-zalo-drafts-' + owner; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  state(id: string): LedgerState | undefined { return this.entries.get(id)?.state; }
  request(id: string): string | undefined { return this.entries.get(id)?.requestId; }
  owns(requestId: string) { return [...this.entries.values()].some(entry => entry.requestId === requestId); }
  /** Rejects when the record cannot be read, so a draft of unknown state is not offered as new. */
  load() {
    return this.loading ??= this.storage.getItemAsync(this.key).then(raw => {
      let saved: unknown = [];
      try { saved = JSON.parse(raw || '[]'); } catch { /* A damaged record is replaced by the next write. */ }
      for (const item of Array.isArray(saved) ? saved : []) if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string' &&
        ['saving', 'saved'].includes(item[2]) && Number.isFinite(item[3]) && item[3] + DAY > Date.now() && !this.entries.has(item[0]))
        this.entries.set(item[0], { requestId: item[1], state: item[2], expiresAt: item[3] });
    }).catch(error => { this.loading = null; throw error; });
  }
  private async changed() {
    this.listeners.forEach(listener => listener());
    const durable = [...this.entries].filter(([, entry]) => entry.state === 'saving' || entry.state === 'saved').map(([id, entry]) => [id, entry.requestId, entry.state, entry.expiresAt]);
    try { if (durable.length) await this.storage.setItemAsync(this.key, JSON.stringify(durable)); else await this.storage.deleteItemAsync(this.key); }
    catch { /* The in-memory record still protects this session. */ }
  }
  /** An unconfirmed save keeps its request ID, so Google saves of the same draft are recognised by the server. */
  begin(id: string, expiresAt: number, createId: () => string): string {
    const existing = this.entries.get(id);
    if (existing && existing.state !== 'failed') return existing.requestId;
    const requestId = createId(); this.entries.set(id, { requestId, state: 'review', expiresAt }); return requestId;
  }
  async report(requestId: string, result: 'started' | 'saved' | 'failed') {
    await this.load().catch(() => undefined);
    const found = [...this.entries].find(([, entry]) => entry.requestId === requestId);
    if (!found || found[1].state === 'saved') return;
    // A failed entry stays known: the open form may retry with the same request ID.
    const state = result === 'started' ? 'saving' : result;
    if (found[1].state === state) return;
    this.entries.set(found[0], { ...found[1], state });
    await this.changed();
  }
  async forget(ids?: string[]) {
    let removed = false;
    for (const id of ids ?? [...this.entries.keys()]) removed = this.entries.delete(id) || removed;
    if (removed) await this.changed();
  }
}
