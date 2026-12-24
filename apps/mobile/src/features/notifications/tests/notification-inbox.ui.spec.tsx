import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider } from 'react-native-paper';
const mockRequest = jest.fn();
const mockManager = { sessionEpoch: 1, authorized: (request: (token: string) => unknown) => request('synthetic') };
let mockOwner = 'owner-a';
jest.mock('../../auth/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: mockOwner }, manager: mockManager }),
}));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ t: (english: string) => english }),
}));
jest.mock('../../../shared/api/http-client', () => ({ createHttpClient: () => mockRequest }));
jest.mock('../../../shared/components/KeyboardSafeDialog', () => ({
  KeyboardSafeDialog: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null,
}));
process.env.EXPO_PUBLIC_API_URL = 'https://example.invalid';
const { useNotificationInbox } = require('../useNotificationInbox') as typeof import('../useNotificationInbox');

beforeEach(() => {
  mockOwner = 'owner-a';
  mockManager.sessionEpoch = 1;
  mockRequest.mockReset();
});

function InboxView({ open }: { open: (id: string) => void }) {
  const inbox = useNotificationInbox(open, () => {});
  return <>{inbox.bell}{inbox.screen}
    <Pressable accessibilityRole="button" accessibilityLabel="Refresh inbox" onPress={() => void inbox.refresh()}><Text>Refresh</Text></Pressable>
  </>;
}

const wrap = (open = jest.fn()) => <PaperProvider settings={{ icon: () => null }}><InboxView open={open} /></PaperProvider>;
const row = (id: string, read = false) => ({ id, jobId: `job-${id}`, createdAt: '2026-11-18T01:00:00Z', read });
it('exposes the counted bell but excludes its decorative number from accessibility queries', async () => {
  mockRequest.mockResolvedValue({ items: [], unread: 7, next: null });
  await render(wrap());
  expect(await screen.findByRole('button', { name: 'Notifications, 7 unread' })).toBeTruthy();
  expect(screen.getByText('7', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('7')).toBeNull();
});
it.each([0, 1, 105])('keeps the bell count accurate with %i unread while hiding its visible badge', async unread => {
  mockRequest.mockResolvedValue({ items: [], unread, next: null });
  await render(wrap());
  expect(await screen.findByRole('button', { name: unread ? `Notifications, ${unread} unread` : 'Notifications' })).toBeTruthy();
  if (unread) {
    const visual = unread > 99 ? '99+' : String(unread);
    expect(screen.getByText(visual, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(visual)).toBeNull();
  }
});
it('groups compact notification rows by date without repeating read labels', async () => {
  mockRequest.mockResolvedValue({ items: [row('one'), row('two', true), { ...row('older', true), createdAt: '2026-11-17T01:00:00Z' }], unread: 1, next: null });
  await render(wrap());
  expect(await screen.findByRole('button', { name: 'Document result ready, unread' })).toBeTruthy();
  expect(screen.getAllByText('November 18, 2026')).toHaveLength(1);
  expect(screen.getAllByText('November 17, 2026')).toHaveLength(1);
  expect(screen.queryByText('Read')).toBeNull();
  expect(screen.queryByText('Unread')).toBeNull();
});
it.each([MD3LightTheme, MD3DarkTheme])('distinguishes unread cards and updates their appearance only after a successful read in theme $dark', async theme => {
  mockRequest.mockImplementation(async (_path, method) => method === 'POST' ? { unread: 0 }
    : { items: [row('new'), row('old', true)], unread: 1, next: null });
  const open = jest.fn();
  await render(<PaperProvider theme={theme} settings={{ icon: () => null }}><InboxView open={open} /></PaperProvider>);
  const unread = await screen.findByRole('button', { name: 'Document result ready, unread' });
  const read = screen.getByRole('button', { name: 'Document result ready, read' });
  expect(unread).toHaveStyle({ backgroundColor: '#334155' });
  expect(read).toHaveStyle({ backgroundColor: theme.colors.surface });
  expect(screen.getByText('1 unread')).toBeTruthy();
  expect(screen.queryByText('Read')).toBeNull();
  expect(screen.queryByText('Unread')).toBeNull();
  await waitFor(() => expect(unread).toBeEnabled());
  await fireEvent.press(unread);
  await waitFor(() => expect(open).toHaveBeenCalledWith('job-new'));
  expect(screen.queryByText('Unread')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Notifications, 1 unread' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Document result ready, read' })).toHaveLength(2);
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}

it('opens the inbox without marking read, decrements after a tap, and reloads on reopen', async () => {
  let read = false;
  mockRequest.mockImplementation(async (path: string, method: string) => {
    if (method === 'POST') { read = true; return { unread: 0 }; }
    return { unread: read ? 0 : 1, next: null, items: [{ id: 'id', jobId: 'job', createdAt: '2026-11-17T00:00:00Z', read }] };
  });
  const open = jest.fn();
  function View() {
    const [visible, setVisible] = useState(false);
    const inbox = useNotificationInbox(jobId => { open(jobId); setVisible(false); }, () => setVisible(true));
    return <>{inbox.bell}{visible && inbox.screen}</>;
  }
  await render(<PaperProvider settings={{ icon: () => null }}><View /></PaperProvider>);
  const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
  await fireEvent.press(bell);
  const item = await screen.findByRole('button', { name: 'Document result ready, unread' });
  expect(mockRequest.mock.calls.every(([, method]) => method === 'GET')).toBe(true);
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  await waitFor(() => expect(open).toHaveBeenCalledWith('job'));
  expect(screen.queryByRole('button', { name: 'Notifications, 1 unread' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Notifications' }));
  expect(await screen.findByRole('button', { name: 'Document result ready, read' })).toBeTruthy();
});

it('shows the empty inbox without marking anything read', async () => {
  mockRequest.mockResolvedValue({ items: [], unread: 0, next: null });
  await render(wrap());
  expect(await screen.findByText('No notifications yet.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

it('keeps unread accurate when refresh and another tap race with a read', async () => {
  const read = deferred<{ unread: number }>();
  mockRequest.mockImplementation((_path, method) => method === 'POST' ? read.promise
    : Promise.resolve({ items: [row('one')], unread: 1, next: null }));
  const open = jest.fn();
  await render(wrap(open));
  const item = await screen.findByRole('button', { name: 'Document result ready, unread' });
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  await fireEvent.press(item);
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh inbox' }));
  expect(mockRequest.mock.calls.filter(([, method]) => method === 'GET')).toHaveLength(1);
  expect(mockRequest.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);
  await act(async () => read.resolve({ unread: 0 }));
  expect(await screen.findByRole('button', { name: 'Document result ready, read' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Notifications, 1 unread' })).toBeNull();
  expect(open).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Document result ready, read' }));
  expect(mockRequest.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);
});

it('ignores the previous owner’s pending page after an account switch', async () => {
  const old = deferred<unknown>();
  mockRequest.mockReturnValueOnce(old.promise).mockResolvedValue({ items: [row('new')], unread: 2, next: null });
  const open = jest.fn();
  const view = await render(wrap(open));
  mockOwner = 'owner-b';
  mockManager.sessionEpoch = 2;
  await view.rerender(wrap(open));
  expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeTruthy();
  await act(async () => old.resolve({ items: [row('old')], unread: 9, next: null }));
  expect(screen.queryByRole('button', { name: 'Notifications, 9 unread' })).toBeNull();
  const item = screen.getByRole('button', { name: 'Document result ready, unread' });
  mockRequest.mockResolvedValueOnce({ unread: 1 });
  await fireEvent.press(item);
  await waitFor(() => expect(open).toHaveBeenCalledWith('job-new'));
});

it('preserves unread after a failed read and lets the user retry', async () => {
  mockRequest.mockImplementation(async (_path, method) => {
    if (method === 'POST') throw new Error('offline');
    return { items: [row('one')], unread: 1, next: null };
  });
  const open = jest.fn();
  await render(wrap(open));
  const item = await screen.findByRole('button', { name: 'Document result ready, unread' });
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not update notifications.');
  expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  mockRequest.mockResolvedValueOnce({ unread: 0 });
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  await waitFor(() => expect(open).toHaveBeenCalledWith('job-one'));
});

it('deduplicates overlapping pages and keeps the first page on a load-more failure', async () => {
  mockRequest.mockResolvedValueOnce({ items: [row('one')], unread: 2, next: 'cursor' })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [row('one'), row('two')], unread: 2, next: null });
  await render(wrap());
  const more = await screen.findByRole('button', { name: 'Load more' });
  await waitFor(() => expect(more).toBeEnabled());
  await fireEvent.press(more);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: 'Document result ready, unread' })).toHaveLength(1);
  await waitFor(() => expect(more).toBeEnabled());
  await fireEvent.press(more);
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Document result ready, unread' })).toHaveLength(2));
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  expect(mockRequest.mock.calls[2][4]).toEqual({ before: 'cursor' });
});

function PushView({ open, onReady }: { open: (id: string) => void; onReady: (markPush: (jobId: string) => Promise<void>) => void }) {
  const inbox = useNotificationInbox(open, () => {});
  onReady(inbox.markPush);
  return <>{inbox.bell}{inbox.screen}</>;
}

it('sends a push-tap read that arrives while a card read is still in flight', async () => {
  const cardRead = deferred<{ unread: number }>();
  const posts: string[] = [];
  let unread = 2;
  mockRequest.mockImplementation((path: string, method: string) => {
    if (method === 'POST') {
      posts.push(path);
      if (posts.length === 1) return cardRead.promise;
      unread = 0;
      return Promise.resolve({ unread });
    }
    return Promise.resolve({ items: [row('one'), row('two', unread === 0)], unread, next: null });
  });
  let markPush!: (jobId: string) => Promise<void>;
  const open = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><PushView open={open} onReady={value => { markPush = value; }} /></PaperProvider>);
  const [first] = await screen.findAllByRole('button', { name: 'Document result ready, unread' });
  await waitFor(() => expect(first).toBeEnabled());
  await fireEvent.press(first);
  await act(async () => { await markPush('job-two'); });
  expect(posts).toEqual(['notifications/inbox/one/read']);
  await act(async () => cardRead.resolve({ unread: 1 }));
  await waitFor(() => expect(posts).toEqual(['notifications/inbox/one/read', 'notifications/inbox/jobs/job-two/read']));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy());
  expect(open).toHaveBeenCalledWith('job-one');
  expect(open).toHaveBeenCalledTimes(1);
});

it('drops a deferred push read when the account changes before it can be sent', async () => {
  const cardRead = deferred<{ unread: number }>();
  const posts: string[] = [];
  mockRequest.mockImplementation((path: string, method: string) => {
    if (method === 'POST') { posts.push(path); return cardRead.promise; }
    return Promise.resolve({ items: [row('one')], unread: 1, next: null });
  });
  let markPush!: (jobId: string) => Promise<void>;
  const open = jest.fn();
  const view = () => <PaperProvider settings={{ icon: () => null }}><PushView open={open} onReady={value => { markPush = value; }} /></PaperProvider>;
  const mounted = await render(view());
  const item = await screen.findByRole('button', { name: 'Document result ready, unread' });
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  await act(async () => { await markPush('job-other'); });
  expect(posts).toEqual(['notifications/inbox/one/read']);
  mockOwner = 'owner-b';
  mockManager.sessionEpoch = 2;
  await mounted.rerender(view());
  await act(async () => cardRead.resolve({ unread: 0 }));
  expect(posts).toEqual(['notifications/inbox/one/read']);
  expect(open).not.toHaveBeenCalled();
});

describe('Zalo drafts in the bell', () => {
  const draft = { draftId: 'a'.repeat(32), count: 1, confirmed: false, createdAt: '2026-11-19T01:00:00Z', read: false };
  function DraftView({ openDraft }: { openDraft: jest.Mock }) { const inbox = useNotificationInbox(() => {}, () => {}, openDraft); return <>{inbox.bell}{inbox.screen}</>; }
  const show = (openDraft = jest.fn()) => render(<PaperProvider settings={{ icon: () => null }}><DraftView openDraft={openDraft} /></PaperProvider>);
  it('counts and lists them with document results, newest first, and opens the draft', async () => {
    let read = false; const openDraft = jest.fn();
    mockRequest.mockImplementation(async (_path, method) => { if (method === 'POST') { read = true; return { ok: true }; } return { items: [row('one')], unread: 1, next: null, zalo: [{ ...draft, read }, { ...draft, draftId: 'b'.repeat(32), count: 2, confirmed: true, createdAt: '2026-11-17T01:00:00Z', read: true }] }; });
    await show(openDraft); expect(await screen.findByRole('button', { name: 'Notifications, 2 unread' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /, (un)?read$/ }).map(item => item.props.accessibilityLabel).filter(label => !/^Notifications/.test(label))).toEqual(['New draft from Zalo, unread', 'Document result ready, unread', 'Zalo schedule to save, read']);
    const item = screen.getByRole('button', { name: 'New draft from Zalo, unread' }); await waitFor(() => expect(item).toBeEnabled()); await fireEvent.press(item);
    expect(openDraft).toHaveBeenCalledWith(draft.draftId, true); expect(mockRequest).toHaveBeenCalledWith(`notifications/inbox/zalo/${draft.draftId}/read`, 'POST', {}, 'synthetic');
    expect(await screen.findByRole('button', { name: 'Notifications, 1 unread' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Zalo schedule to save, read' })); expect(openDraft).toHaveBeenLastCalledWith('b'.repeat(32), false);
  });
  it('opens Calendar even when the draft is gone, then drops the row', async () => {
    let gone = false; const openDraft = jest.fn();
    mockRequest.mockImplementation(async (_path, method) => { if (method === 'POST') { gone = true; throw new Error('404'); } return { items: [], unread: 0, next: null, zalo: gone ? [] : [draft] }; });
    await show(openDraft); const item = await screen.findByRole('button', { name: 'New draft from Zalo, unread' }); await waitFor(() => expect(item).toBeEnabled()); await fireEvent.press(item);
    expect(openDraft).toHaveBeenCalledTimes(1); expect(await screen.findByText('No notifications yet.')).toBeTruthy(); expect(screen.queryByRole('alert')).toBeNull();
  });
});
