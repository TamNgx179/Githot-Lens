import React from 'react';
import { AppState, Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { AuthFailure } from '../../auth/services/session-manager';
import { ZaloConnection } from '../components/ZaloConnection';
import { ZaloDrafts } from '../components/ZaloDrafts';
import { DraftLedger } from '../services/draft-ledger';
import { zaloApi, zaloLedger } from '../services/zalo-runtime';
jest.mock('../../auth/context/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: 'en', t: (en: string) => en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => `8ff68d83-3448-412b-8cb8-${String(++mockId).padStart(12, '0')}` }));
jest.mock('../services/zalo-runtime', () => ({ zaloApi: { status: jest.fn(), createCode: jest.fn(), unlink: jest.fn(), drafts: jest.fn(), removeDraft: jest.fn() },
  zaloLedger: jest.fn(), codeCopier: () => mockCopy }));
jest.mock('../../notifications/PushTargetProvider', () => ({ usePushTarget: () => mockPush }));
jest.mock('../../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockShow }) }));
let mockAuth: any, mockId = 0, mockPush: any;
const mockShow = jest.fn();
const mockCopy = jest.fn(async () => {}), api = zaloApi as jest.Mocked<typeof zaloApi>;
const unlinked = { available: true, botUrl: 'https://zalo.me/1', link: null, pendingDrafts: 0 }, linked = { ...unlinked, link: { displayName: 'An' }, pendingDrafts: 1 };
const draft = { id: 'one', expiresAt: Date.now() + 1e8, draft: { title: 'Họp', date: '2026-12-28', endDate: '2026-12-28', start: '09:00', end: '10:00', allDay: false, location: 'A3', recurrence: { frequency: 'daily' as const, interval: 1, count: 3 } } };
const wrap = (node: React.ReactNode) => <PaperProvider settings={{ icon: () => null }}>{node}</PaperProvider>;
const press = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('button', { name })); };
beforeEach(() => {
  mockPush = { draft: null, draftDone: jest.fn(() => { mockPush = { ...mockPush, draft: null }; }), arrivals: 0 };
  mockAuth = { user: { id: 'a' }, manager: { sessionEpoch: 1, authorized: (action: any) => action('token') } };
  const ledgers = new Map<string, DraftLedger>();
  (zaloLedger as jest.Mock).mockImplementation((owner: string) => {
    if (!ledgers.has(owner)) ledgers.set(owner, new DraftLedger(owner, { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
    return ledgers.get(owner);
  });
  api.status.mockResolvedValue(linked); api.drafts.mockResolvedValue([draft]); api.removeDraft.mockResolvedValue(undefined); api.unlink.mockResolvedValue(undefined);
  api.createCode.mockResolvedValue({ code: 'ABCD-2345', deadline: Date.now() + 600_000, botUrl: 'https://zalo.me/1' });
});
afterEach(() => { cleanup(); jest.clearAllMocks(); jest.restoreAllMocks(); });

it.each(['unavailable', 'unknown'])('shows nothing in Profile when the feature is %s', async kind => {
  if (kind === 'unavailable') api.status.mockResolvedValue({ ...unlinked, available: false }); else api.status.mockRejectedValue(new Error('offline'));
  await render(wrap(<ZaloConnection />)); await waitFor(() => expect(api.status).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /Zalo/ })).toBeNull();
});
it('requests a code only after agreement and updates itself when linking completes', async () => {
  api.status.mockResolvedValue(unlinked); const foreground: any[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { foreground.push(listener); return { remove: jest.fn() } as any; });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Not connected' }));
  expect(screen.getByText(/privately or by mentioning it in a group, are processed by Zalo, the Lens server and the AI provider/)).toBeTruthy(); expect(screen.getByText(/visible to everyone/)).toBeTruthy(); expect(api.createCode).not.toHaveBeenCalled();
  await press('Agree and get code'); expect(await screen.findByText('ABCD-2345')).toBeTruthy(); expect(screen.getByText(/Expires in/)).toBeTruthy(); expect(screen.getByText(/private chat only, never in a group/)).toBeTruthy();
  await press('Copy code'); expect(mockCopy).toHaveBeenCalledWith('ABCD-2345'); await press('Open Zalo'); expect(open).toHaveBeenCalledWith('https://zalo.me/1');
  api.status.mockResolvedValue(linked); await act(async () => { foreground.forEach(listener => listener('active')); });
  expect(await screen.findByText(/Connected as An\./)).toBeTruthy(); expect(screen.queryByText('ABCD-2345')).toBeNull(); expect(screen.getByText(/In a group, type @ and pick the bot/)).toBeTruthy();
});
it('offers a new code after expiry and reports a failed request with a retry', async () => {
  api.status.mockResolvedValue(unlinked); api.createCode.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ code: 'ABCD-2345', deadline: Date.now() - 1, botUrl: null });
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Not connected' }));
  await press('Agree and get code'); expect(await screen.findByText(/That did not work/)).toBeTruthy();
  await press('Agree and get code'); expect(await screen.findByText('This code has expired.')).toBeTruthy(); expect(screen.getByRole('button', { name: 'Get a new code' })).toBeTruthy();
});
it('explains the hourly code limit', async () => {
  api.status.mockResolvedValue(unlinked); api.createCode.mockRejectedValue(new AuthFailure(429, 'ZALO_RATE_LIMITED'));
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Not connected' })); await press('Agree and get code');
  expect(await screen.findByText('Too many codes. Try again in an hour.')).toBeTruthy(); expect(screen.queryByText(/That did not work/)).toBeNull();
});
it('shows the linked account when the server says it is already linked', async () => {
  api.status.mockResolvedValueOnce(unlinked); api.createCode.mockRejectedValue(new AuthFailure(409, 'ZALO_ALREADY_LINKED'));
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Not connected' })); await press('Agree and get code');
  expect(await screen.findByText(/Connected as An\./)).toBeTruthy(); expect(screen.queryByText(/That did not work/)).toBeNull();
});
it('disconnects only after confirming that waiting drafts are deleted', async () => {
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Connected as An' }));
  await press('Disconnect Zalo'); expect(screen.getByText(/Waiting drafts will be deleted/)).toBeTruthy(); expect(api.unlink).not.toHaveBeenCalled();
  await press('Disconnect'); expect(await screen.findByRole('button', { name: 'Zalo, Not connected' })).toBeTruthy(); expect(api.unlink).toHaveBeenCalledTimes(1);
});
const list = async (current: any = null) => { const review = jest.fn(); const view = await render(wrap(<ZaloDrafts current={current} onReview={review} />));
  await fireEvent.press(await screen.findByRole('button', { name: 'From Zalo (1)' })); return { review, view }; };
it('reviews a draft without deleting it, then removes it after the save and retries a failed removal', async () => {
  const { review } = await list(); expect(screen.getByText('Location or room: A3')).toBeTruthy(); expect(screen.getByText(/3 times/)).toBeTruthy();
  await press('Review Họp'); expect(review).toHaveBeenCalledWith(expect.objectContaining({ version: 2, draft: expect.objectContaining({ title: 'Họp' }) })); expect(api.removeDraft).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'From Zalo (1)' })).toBeTruthy(); // A cancelled form keeps it.
  api.removeDraft.mockRejectedValueOnce(new Error('offline')); const ledger = zaloLedger('a'), requestId = review.mock.calls[0][0].requestId;
  await act(async () => { await ledger.report(requestId, 'started'); await ledger.report(requestId, 'saved'); });
  expect(api.removeDraft).toHaveBeenCalledTimes(1); expect(screen.queryByRole('button', { name: /From Zalo/ })).toBeNull();
  await cleanup(); await render(wrap(<ZaloDrafts current={null} onReview={review} />));
  await waitFor(() => expect(api.removeDraft).toHaveBeenCalledTimes(2)); expect(screen.queryByRole('button', { name: /From Zalo/ })).toBeNull();
});
it('warns before repeating an unconfirmed save', async () => {
  const { review } = await list(); await press('Review Họp'); await act(async () => { await zaloLedger('a').report(review.mock.calls[0][0].requestId, 'started'); });
  await press('From Zalo (1)'); expect(screen.getByText(/A save was not confirmed/)).toBeTruthy(); expect(api.removeDraft).not.toHaveBeenCalled();
});
it('dismisses only after confirmation and keeps the draft when removal fails', async () => {
  api.removeDraft.mockRejectedValueOnce(new Error('offline')); await list(); await press('Dismiss Họp'); expect(api.removeDraft).not.toHaveBeenCalled();
  await press('Remove'); expect(await screen.findByText('Could not remove the draft. Try again.')).toBeTruthy(); expect(screen.getByText('Họp')).toBeTruthy();
  await press('Remove'); await waitFor(() => expect(screen.queryByText('Họp')).toBeNull());
});
it('does not replace another unfinished calendar draft', async () => {
  const { review } = await list({ source: 'document', requestId: 'other', draft: draft.draft }); await press('Review Họp');
  expect(review).not.toHaveBeenCalled(); expect(screen.getByText(/Finish the calendar draft/)).toBeTruthy();
});
it('clears one account before another loads and ignores its late response', async () => {
  let late!: (value: any) => void; api.drafts.mockImplementationOnce(() => new Promise(resolve => { late = resolve; })).mockResolvedValue([]);
  const node = () => wrap(<ZaloDrafts current={null} onReview={jest.fn()} />), view = await render(node());
  await waitFor(() => expect(api.drafts).toHaveBeenCalledTimes(1)); mockAuth = { ...mockAuth, user: { id: 'b' }, manager: { ...mockAuth.manager, sessionEpoch: 2 } };
  await view.rerender(node()); await act(async () => { late([draft]); }); expect(screen.queryByRole('button', { name: /From Zalo/ })).toBeNull();
});
it('offers a retry when a linked account cannot load drafts', async () => {
  api.drafts.mockRejectedValueOnce(new Error('offline')); await render(wrap(<ZaloDrafts current={null} onReview={jest.fn()} />));
  await fireEvent.press(await screen.findByRole('button', { name: 'Retry Zalo drafts' })); expect(await screen.findByRole('button', { name: 'From Zalo (1)' })).toBeTruthy();
});
const tap = async (target: any, props: any = {}) => { mockPush = { ...mockPush, draft: { draftId: 'one', single: true, seq: 1, ...target } }; const review = jest.fn();
  const node = () => wrap(<ZaloDrafts current={null} onReview={review} {...props} />), view = await render(node()); return { review, view, node }; };
it('opens the tapped draft for review after fetching the list again, once', async () => {
  const { review, view, node } = await tap({}); await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
  expect(review).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ title: 'Họp' }) })); expect(mockPush.draftDone).toHaveBeenCalledWith(1); expect(mockShow).not.toHaveBeenCalled();
  await view.rerender(node()); expect(review).toHaveBeenCalledTimes(1);
});
it('opens the list for several drafts and says when a tapped draft is gone', async () => {
  const several = await tap({ single: false }); expect(await screen.findByText('Not saved yet. Review each one before saving.')).toBeTruthy(); expect(several.review).not.toHaveBeenCalled();
  await cleanup(); const gone = await tap({ draftId: 'other' }); await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.stringMatching(/already saved, removed or has expired/), 'info')); expect(gone.review).not.toHaveBeenCalled();
});
it('never replaces open work when a notification is tapped', async () => {
  const { review } = await tap({}, { editing: true }); await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.stringMatching(/Finish what is open/), 'info')); expect(review).not.toHaveBeenCalled();
  await cleanup(); mockShow.mockClear(); await tap({ draftId: 'other' }, { editing: true }); await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.stringMatching(/already saved, removed or has expired/), 'info'));
  await cleanup(); const busy = await tap({}, { current: { source: 'document', requestId: 'other', draft: draft.draft } });
  expect(await screen.findByText('Not saved yet. Review each one before saving.')).toBeTruthy(); expect(busy.review).not.toHaveBeenCalled();
});
it('keeps a tapped draft waiting through a failed load and opens it after the retry', async () => {
  api.status.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  const { review } = await tap({}); await fireEvent.press(await screen.findByRole('button', { name: 'Retry Zalo drafts' })); await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
});
it('refreshes the list when a notification arrives while Calendar is open', async () => {
  api.drafts.mockResolvedValueOnce([]); const node = () => wrap(<ZaloDrafts current={null} onReview={jest.fn()} />), view = await render(node()); await waitFor(() => expect(api.drafts).toHaveBeenCalledTimes(1));
  mockPush = { ...mockPush, arrivals: 1 }; await view.rerender(node()); expect(await screen.findByRole('button', { name: 'From Zalo (1)' })).toBeTruthy();
});
