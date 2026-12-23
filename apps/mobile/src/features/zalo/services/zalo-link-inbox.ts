/** One-time Zalo link that opened the app. It waits here while the session is restored or the user signs in. */
let waiting: string | null = null, last: string | null = null;
const listeners = new Set<() => void>(), linked = new Set<() => void>();

export function readZaloTicket(url: string): string | null { return /^githotlens:\/\/zalo-link\/?\?t=([a-f0-9]{32})$/.exec(url)?.[1] ?? null; }
/** Android reports the launch link again later in the same process, so each link is taken once. */
export function offerZaloLink(url: string) {
  const ticket = readZaloTicket(url);
  if (!ticket || ticket === last) return;
  waiting = last = ticket; listeners.forEach(listener => listener());
}
export const zaloLinkInbox = {
  current: () => waiting,
  clear: () => { waiting = null; listeners.forEach(listener => listener()); },
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  /** Lets an open Profile refresh after linking. */
  notifyLinked: () => linked.forEach(listener => listener()),
  onLinked: (listener: () => void) => { linked.add(listener); return () => { linked.delete(listener); }; },
};
