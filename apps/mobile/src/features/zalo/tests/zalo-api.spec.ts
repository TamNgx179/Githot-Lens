import { offerZaloLink, zaloLinkInbox } from '../services/zalo-link-inbox';
import { parseDrafts, parseStatus, secureBotUrl, zaloAppUrl, zaloReview, createZaloApi } from '../services/zalo-api';
import { DraftLedger } from '../services/draft-ledger';
const now = Date.parse('2026-12-23T00:00:00Z'), later = '2026-12-30T00:00:00Z', id = 'ec178889-53c2-4d51-b2e1-38a5a5556789';
const draft = { title: 'Họp', date: '2026-12-28', start: '09:00', end: '10:00' }; // Monday
const drafts = (...items: unknown[]) => parseDrafts({ items }, now);
const item = (change: object = {}, extra: object = {}) => ({ id: 'one', createdAt: later, expiresAt: later, draft: { ...draft, ...change }, ...extra });
afterEach(() => { jest.restoreAllMocks(); });

it('accepts only a secure bot link and sanitizes the linked name', () => {
  expect(secureBotUrl('https://zalo.me/1')).toBe('https://zalo.me/1');
  for (const url of ['http://zalo.me/1', 'zalo://x', 'javascript:alert(1)', 'https://u:p@zalo.me', 5]) expect(secureBotUrl(url)).toBeNull();
  expect(parseStatus({ available: true, botUrl: 'http://x', link: { displayName: ' An\n\u202e ' }, pendingDrafts: -4 })).toEqual({ available: true, botUrl: null, link: { displayName: 'An' }, pendingDrafts: 0 });
  expect(parseStatus({ available: false, link: { displayName: 'An' } }).link).toBeNull(); expect(() => parseStatus({})).toThrow();
});
it('opens the Zalo app only for a numeric zalo.me bot link', () => {
  for (const url of ['https://zalo.me/4494201221750258763', 'https://zalo.me/4494201221750258763?src=qr']) expect(zaloAppUrl(url)).toBe('zalo://zaloapp.com/qr/link/4494201221750258763');
  for (const url of ['https://zalo.me/', 'https://zalo.me/g/abc', 'https://zalo.me.evil.com/1', 'https://example.com/1', 'https://zalo.me/1/../x']) expect(zaloAppUrl(url)).toBeNull();
});
it('takes each link that opens the app once and ignores everything else', () => {
  const link = 'githotlens://zalo-link?t=' + 'a1'.repeat(16);
  for (const url of ['githotlens://auth?t=' + 'a1'.repeat(16), link + '0', link.slice(0, -1), 'https://x/?' + link]) { offerZaloLink(url); expect(zaloLinkInbox.current()).toBeNull(); }
  offerZaloLink(link); expect(zaloLinkInbox.current()).toBe('a1'.repeat(16)); zaloLinkInbox.clear(); offerZaloLink(link); expect(zaloLinkInbox.current()).toBeNull();
});
it('skips malformed, expired and duplicate drafts without hiding valid ones', () => {
  expect(drafts(null, item({ title: '' }, { id: 'a' }), item({ date: 'x' }, { id: 'b' }), item({}, { id: '../x' }), item({}, { id: 'c', expiresAt: '2026-01-01T00:00:00Z' }), item(), item()).map(value => value.id)).toEqual(['one']);
  expect(() => parseDrafts({ items: 'x' }, now)).toThrow();
});
it('opens complete drafts through the v2 contract with location, repeat and warnings', () => {
  const recurrence = { frequency: 'weekly', interval: 1, weekdays: [1, 3], until: '2027-01-30' };
  const [value] = drafts(item({ location: ' Phòng A3 ', recurrence, calendarId: 'x' }, { warnings: ['TIME_NOT_IN_SOURCE', 'FUTURE'] }));
  expect(zaloReview(value, id)).toMatchObject({ version: 2, requestId: id, requiresConfirmation: true, draft: { ...draft, location: 'Phòng A3', recurrence }, review: { warnings: ['TIME_NOT_IN_SOURCE'], extracted: { start: '09:00' } } });
  expect(value.draft).not.toHaveProperty('calendarId');
});
it('never passes a raw rule and still opens a draft that has no time yet', () => {
  const [value] = drafts(item({ start: undefined, end: undefined, recurrence: 'RRULE:FREQ=DAILY' })), request = zaloReview(value, id);
  expect(request).toMatchObject({ source: 'document', draft: { start: '', end: '' }, review: { warnings: ['RECURRENCE_NEEDS_REVIEW'] } });
  expect(request.draft).not.toHaveProperty('recurrence');
});
it('hides the feature on an old server and handles an empty 204 response', async () => {
  const api = createZaloApi('https://example.test'), json = jest.fn();
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) } as never).mockResolvedValueOnce({ ok: true, status: 204, json } as never);
  expect((await api.status('t')).available).toBe(false); await api.removeDraft('t', 'one');
  expect(json).not.toHaveBeenCalled(); expect(fetchMock.mock.calls[1][0]).toBe('https://example.test/v1/zalo-bot/drafts/one');
});
it('persists only sent drafts per account, survives restart and reuses an unconfirmed request', async () => {
  const data = new Map<string, string>(), storage = { getItemAsync: async (key: string) => data.get(key) ?? null, setItemAsync: async (key: string, value: string) => { data.set(key, value); }, deleteItemAsync: async (key: string) => { data.delete(key); } };
  const expiresAt = Date.now() + 1000, first = new DraftLedger('a', storage);
  expect(first.begin('one', expiresAt, () => 'r1')).toBe('r1'); expect(data.size).toBe(0);
  await first.report('unrelated', 'saved'); await first.report('r1', 'started');
  const restarted = new DraftLedger('a', storage); await restarted.load();
  expect(restarted.state('one')).toBe('saving'); expect(restarted.begin('one', expiresAt, () => 'r2')).toBe('r1');
  await restarted.report('r1', 'saved'); await restarted.report('r1', 'failed'); expect(restarted.state('one')).toBe('saved');
  const other = new DraftLedger('b', storage); await other.load(); expect(other.state('one')).toBeUndefined();
  await restarted.forget(['one']); expect(data.size).toBe(0);
});
it('allows a fresh attempt after a definite failure', async () => {
  const ledger = new DraftLedger('a', { getItemAsync: async () => null, setItemAsync: async () => { throw new Error('full'); }, deleteItemAsync: async () => {} });
  ledger.begin('one', 1, () => 'r1'); await ledger.report('r1', 'started'); expect(ledger.state('one')).toBe('saving');
  await ledger.report('r1', 'failed');
  await ledger.report('r1', 'started'); expect(ledger.state('one')).toBe('saving'); // Same form, second try.
  await ledger.report('r1', 'failed'); expect(ledger.begin('one', 1, () => 'r2')).toBe('r2');
});
