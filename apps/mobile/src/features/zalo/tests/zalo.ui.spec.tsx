import React from 'react';
import { Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { AuthFailure } from '../../auth/services/session-manager';
import { ZaloConnection } from '../components/ZaloConnection';
import { ZaloDrafts } from '../components/ZaloDrafts';
import { ZaloConfirmedSaver } from '../components/ZaloConfirmedSaver';
import { ZaloLinkPrompt } from '../components/ZaloLinkPrompt';
import { offerZaloLink, zaloLinkInbox } from '../services/zalo-link-inbox';
import { DraftLedger } from '../services/draft-ledger';
import { autoSaveConfirmed, onConfirmedSaved, zaloApi, zaloLedger } from '../services/zalo-runtime';
jest.mock('../../auth/context/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: 'en', t: (en: string) => en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => `8ff68d83-3448-412b-8cb8-${String(++mockId).padStart(12, '0')}` }));
jest.mock('../services/zalo-runtime', () => ({ zaloApi: { status: jest.fn(), previewLink: jest.fn(), link: jest.fn(), unlink: jest.fn(), drafts: jest.fn(), removeDraft: jest.fn() },
  zaloLedger: jest.fn(), autoSaveConfirmed: jest.fn(async () => undefined), onConfirmedSaved: jest.fn(() => () => undefined) }));
jest.mock('../../notifications/PushTargetProvider', () => ({ usePushTarget: () => mockPush }));
jest.mock('../../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockShow }) }));
let mockAuth: any, mockId = 0, mockPush: any;
const mockShow = jest.fn();
const api = zaloApi as jest.Mocked<typeof zaloApi>;
const unlinked = { available: true, botUrl: 'https://zalo.me/1', link: null, pendingDrafts: 0 }, linked = { ...unlinked, link: { displayName: 'An' }, pendingDrafts: 1 };
const draft = { id: 'one', expiresAt: Date.now() + 1e8, draft: { title: 'Họp', date: '2026-12-28', endDate: '2026-12-28', start: '09:00', end: '10:00', allDay: false, location: 'A3', recurrence: { frequency: 'daily' as const, interval: 1, count: 3 } } };
const wrap = (node: React.ReactNode) => <PaperProvider settings={{ icon: () => null }}>{node}</PaperProvider>;
const press = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('button', { name })); };
beforeEach(() => {
  mockPush = { draft: null, draftDone: jest.fn(() => { mockPush = { ...mockPush, draft: null }; }), arrivals: 0 };
  mockAuth = { user: { id: 'a', email: 'an@example.com' }, manager: { sessionEpoch: 1, authorized: (action: any) => action('token') } };
  const ledgers = new Map<string, DraftLedger>();
  (zaloLedger as jest.Mock).mockImplementation((owner: string) => {
    if (!ledgers.has(owner)) ledgers.set(owner, new DraftLedger(owner, { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
    return ledgers.get(owner);
  });
  api.status.mockResolvedValue(linked); api.drafts.mockResolvedValue([draft]); api.removeDraft.mockResolvedValue(undefined); api.unlink.mockResolvedValue(undefined);
  api.previewLink.mockResolvedValue('An'); api.link.mockResolvedValue(undefined); zaloLinkInbox.clear();
});
afterEach(() => { cleanup(); jest.clearAllMocks(); jest.restoreAllMocks(); });

it.each(['unavailable', 'unknown'])('shows nothing in Profile when the feature is %s', async kind => {
  if (kind === 'unavailable') api.status.mockResolvedValue({ ...unlinked, available: false }); else api.status.mockRejectedValue(new Error('offline'));
  await render(wrap(<ZaloConnection />)); await waitFor(() => expect(api.status).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /Zalo/ })).toBeNull();
});
it('explains how to connect without any code', async () => {
  api.status.mockResolvedValue(unlinked); const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: 'Zalo, Not connected' }));
  expect(screen.getByText(/Send the Lens bot any message/)).toBeTruthy(); expect(screen.getByText(/privately or by mentioning it in a group, are processed by Zalo, the Lens server and the AI provider/)).toBeTruthy(); expect(screen.getByText(/visible to everyone/)).toBeTruthy(); expect(screen.queryByText(/code/i)).toBeNull();
  await press('Open Zalo'); expect(open.mock.calls).toEqual([['zalo://zaloapp.com/qr/link/1']]);
  open.mockClear(); open.mockRejectedValueOnce(new Error('no app')); await press('Open Zalo'); await waitFor(() => expect(open.mock.calls).toEqual([['zalo://zaloapp.com/qr/link/1'], ['https://zalo.me/1']])); expect(screen.queryByText(/Could not open Zalo/)).toBeNull();
  open.mockRejectedValue(new Error('none')); await press('Open Zalo'); expect(await screen.findByText(/Could not open Zalo/)).toBeTruthy();
});
it.each([[unlinked, /cannot send the connection link/], [linked, /You can still send schedules/]])('says when the bot cannot answer', async (state, text) => {
  api.status.mockResolvedValue({ ...state, repliesPaused: true }); await render(wrap(<ZaloConnection />)); await fireEvent.press(await screen.findByRole('button', { name: /^Zalo/ })); expect(screen.getByText(text)).toBeTruthy();
});
let tickets = 0; const opened = () => offerZaloLink('githotlens://zalo-link?t=' + String(++tickets).padStart(32, '0'));
it('connects only after confirming both accounts and refreshes an open Profile', async () => {
  api.status.mockResolvedValue(unlinked); await render(wrap(<><ZaloConnection /><ZaloLinkPrompt /></>)); await screen.findByRole('button', { name: 'Zalo, Not connected' });
  await act(async () => opened()); expect(await screen.findByText(/an@example\.com/)).toBeTruthy(); expect(screen.getByText(/Continue only if this is your own Zalo/)).toBeTruthy(); expect(api.link).not.toHaveBeenCalled();
  api.status.mockResolvedValue(linked); await press('Connect'); expect(api.link).toHaveBeenCalledWith('token', expect.stringMatching(/^0+1$/)); expect(mockShow).toHaveBeenCalledWith('Zalo connected', 'success');
  expect(await screen.findByRole('button', { name: 'Zalo, Connected as An' })).toBeTruthy(); expect(screen.queryByText(/Continue only if/)).toBeNull();
});
it('waits for sign-in and can be declined', async () => {
  const user = mockAuth.user; mockAuth = { ...mockAuth, user: null }; opened(); const view = await render(wrap(<ZaloLinkPrompt />)); expect(api.previewLink).not.toHaveBeenCalled();
  mockAuth = { ...mockAuth, user }; await view.rerender(wrap(<ZaloLinkPrompt />)); await screen.findByRole('button', { name: 'Connect' }); await press('Close'); expect(screen.queryByText('Connect this Zalo?')).toBeNull(); expect(api.link).not.toHaveBeenCalled();
});
it.each([['ZALO_LINK_EXPIRED', /expired or was already used/], ['ZALO_ALREADY_LINKED', /already connected to a Zalo account/], ['ZALO_ACCOUNT_TAKEN', /another Lens account/], ['ZALO_DISABLED', /not available right now/], ['ZALO_RATE_LIMITED', /Too many attempts/]])('explains %s without a useless retry', async (code, text) => {
  api.previewLink.mockRejectedValue(new AuthFailure(409, code)); opened(); await render(wrap(<ZaloLinkPrompt />)); expect(await screen.findByText(text)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Connect|Retry/ })).toBeNull();
});
it('can retry after a network failure at either step', async () => {
  api.previewLink.mockRejectedValueOnce(new Error('offline')); api.link.mockRejectedValueOnce(new Error('offline')); opened(); await render(wrap(<ZaloLinkPrompt />));
  await fireEvent.press(await screen.findByRole('button', { name: 'Retry' })); await fireEvent.press(await screen.findByRole('button', { name: 'Connect' })); expect(await screen.findByText(/That did not work/)).toBeTruthy();
  await press('Connect'); await waitFor(() => expect(zaloLinkInbox.current()).toBeNull());
});
it('shows a draft shared by a group member without a linked Zalo account', async () => {
  api.status.mockResolvedValue(unlinked); api.drafts.mockResolvedValue([{ ...draft, sharedBy: 'Bình' }]); await list(); expect(screen.getByText('Shared by Bình in a Zalo group')).toBeTruthy();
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
it('saves what was confirmed in Zalo before listing it, then removes it and says so', async () => {
  const confirmed = { ...draft, approved: true as const }; api.drafts.mockResolvedValue([confirmed]); let told!: (items: any[]) => void; (onConfirmedSaved as jest.Mock).mockImplementation(listener => { told = listener; return () => undefined; });
  (autoSaveConfirmed as jest.Mock).mockImplementation(async () => { const ledger = zaloLedger('a'); await ledger.report(ledger.begin('one', draft.expiresAt, () => 'r'), 'saved'); told([confirmed]); });
  await render(wrap(<><ZaloConfirmedSaver /><ZaloDrafts current={null} onReview={jest.fn()} /></>));
  await waitFor(() => expect(api.removeDraft).toHaveBeenCalled()); expect(mockShow).toHaveBeenCalledWith('Saved "Họp" to the device calendar', 'success'); expect(screen.queryByRole('button', { name: /From Zalo/ })).toBeNull();
});
it('offers a confirmed schedule for review when the phone could not save it', async () => {
  (autoSaveConfirmed as jest.Mock).mockResolvedValue(undefined); api.drafts.mockResolvedValue([{ ...draft, approved: true }]); await list(); expect(screen.getByText(/You confirmed this in Zalo/)).toBeTruthy(); expect(screen.getByRole('button', { name: 'Review Họp' })).toBeTruthy();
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
