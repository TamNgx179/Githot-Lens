import { sameLink, type EventLink } from '../model/linked-edit';
import { calendarOwnerStorage, calendarOwnerTransaction } from './calendar-owner-storage';

type Storage = { getItemAsync(key: string): Promise<string | null> };
/** Calendars are stored once per page and referenced by index, which keeps each secure value small. */
type Page = { v: 1; n: number; c: [string, string][]; g: [number, string][][] };
const PAGES = 20, LIMIT = 1800;
export const eventLinkKeys = (owner: string) => Array.from({ length: PAGES }, (_, index) => `lens-calendar-links-${owner}-${index}`);

function parse(raw: string | null): Page | null {
  try {
    const page = JSON.parse(raw || 'null') as Page;
    if (page?.v !== 1 || !Number.isInteger(page.n) || !page.c.every(item => /^\d{1,18}$/.test(item[0]) && /^[a-f0-9]{64}$/.test(item[1])) ||
      !page.g.every(group => group.length > 1 && group.every(item => page.c[item[0]] && /^\d{1,18}$/.test(item[1])))) return null;
    return page;
  } catch { return null; }
}
const read = (page: Page): EventLink[][] => page.g.map(group => group.map(([index, eventId]) => ({ calendarId: page.c[index][0], identity: page.c[index][1], eventId })));
function build(groups: EventLink[][], n: number): Page {
  const calendars: [string, string][] = [], at = (link: EventLink) => {
    const found = calendars.findIndex(item => item[0] === link.calendarId && item[1] === link.identity);
    return found >= 0 ? found : calendars.push([link.calendarId, link.identity]) - 1;
  };
  const g = groups.map(group => group.map(link => [at(link), link.eventId] as [number, string]));
  return { v: 1, n, c: calendars, g };
}
const load = async (owner: string, storage: Storage) => Promise.all(eventLinkKeys(owner).map(async key => parse(await storage.getItemAsync(key))));

/** Which calendar events came from one creation. The oldest page is reused when the store is full. */
export const eventLinks = (owner: string) => ({
  load: async () => (await load(owner, calendarOwnerStorage(owner))).flatMap(page => page ? read(page) : []),
  add: (group: EventLink[]) => calendarOwnerTransaction(owner, async storage => {
    if (group.length < 2) return;
    const keys = eventLinkKeys(owner), pages = await load(owner, storage);
    for (const [index, page] of pages.entries()) {
      const groups = page ? read(page) : [], found = groups.findIndex(links => links.some(link => group.some(item => sameLink(item, link))));
      if (found < 0) continue;
      const missing = group.filter(item => !groups[found].some(link => sameLink(item, link)));
      if (missing.length) { groups[found].push(...missing); await storage.setItemAsync(keys[index], JSON.stringify(build(groups, page!.n))); }
      return;
    }
    const last = Math.max(-1, ...pages.map(page => page?.n ?? -1)), current = pages.findIndex(page => page?.n === last);
    if (current >= 0) {
      const next = JSON.stringify(build([...read(pages[current]!), group], last));
      if (next.length <= LIMIT) { await storage.setItemAsync(keys[current], next); return; }
    }
    const empty = pages.findIndex(page => !page), oldest = pages.reduce((best, page, index) => page && page.n < (pages[best]?.n ?? Infinity) ? index : best, 0);
    await storage.setItemAsync(keys[empty >= 0 ? empty : oldest], JSON.stringify(build([group], last + 1)));
  }),
  remove: (removed: EventLink[]) => calendarOwnerTransaction(owner, async storage => {
    for (const [index, page] of (await load(owner, storage)).entries()) {
      if (!page) continue;
      const groups = read(page), next = groups.map(group => group.filter(link => !removed.some(item => sameLink(item, link)))).filter(group => group.length > 1);
      if (JSON.stringify(next) !== JSON.stringify(groups)) await storage.setItemAsync(eventLinkKeys(owner)[index], JSON.stringify(build(next, page.n)));
    }
  }),
});
