import React from 'react';
import { AppState } from 'react-native';
import { PaperProvider, MD3DarkTheme } from 'react-native-paper';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CloudJobsPanel } from '../CloudJobsPanel';
jest.mock('../../features/auth/context/AuthProvider', () => ({ useAuth: () => ({ manager: mockManager }) }));
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string, vi: string) => mockVietnamese ? vi : en }) }));
jest.mock('../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockNotice }) }));
jest.mock('../../features/notifications/PushTargetProvider', () => ({ usePushTarget: () => mockPush }));
jest.mock('../local-storage', () => ({ localFeatures: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../CalendarJobResult', () => ({ CalendarJobResult: ({ action, reviewRequest }: any) => {
  require('react').useEffect(() => { if (reviewRequest) action.result(); }, [reviewRequest]); return null;
} }));
const mockManager = {}, mockNotice = jest.fn();
let mockVietnamese = false, mockPush: any, refs: any[], features: any, api: any, runtime: any;
const row = (i: number, state = 'failed') => ({ requestId: 'request-'+i,
  manifest: { purpose: 'calendar-draft', referenceTime: new Date(2_000_000_000_000-i*1000).toISOString() },
  source: { documentId: 'doc-'+i, version: 1 }, snapshot: { jobId: 'job-'+i, state, stateVersion: 1, stage: 'RAW_HANDLER_STAGE' }, deleteRequested: false });
beforeEach(() => {
  AppState.currentState = 'active'; mockVietnamese = false; refs = [row(0), row(1), row(2)];
  mockPush = { target: null, done: jest.fn() };
  features = { isCurrent: () => true, documents: { read: jest.fn(async (id: string) => ({ name: 'Notes '+id.slice(4) })) } };
  api = { capabilities: jest.fn(async () => ({ available: true })), result: jest.fn() };
  runtime = { list: jest.fn(async () => refs), refresh: jest.fn(async () => null), remove: jest.fn(async (id: string) => {
    refs = refs.map(ref=>ref.requestId===id ? { ...ref, deleteRequested: true } : ref); throw new Error('offline');
  }) };
});
afterEach(() => { cleanup(); jest.clearAllMocks(); jest.restoreAllMocks(); });
const show = (dark = false) => render(<PaperProvider theme={dark ? MD3DarkTheme : undefined} settings={{ icon: () => null }}><CloudJobsPanel features={features} shared={{ api, runtime }} /></PaperProvider>);
it('shows two recent sources and pages a full list without raw IDs/stages', async () => {
  refs = Array.from({ length: 23 }, (_, i) => row(i));
  await show(); await screen.findByText('Notes 0');
  expect(screen.queryByText('Notes 2')).toBeNull();
  expect(screen.queryByText('RAW_HANDLER_STAGE')).toBeNull(); expect(screen.queryByText('job-0')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'View all requests (23)' }));
  await screen.findByText('Notes 19'); expect(screen.queryByText('Notes 20')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
  await screen.findByText('Notes 22');
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Notes 22')).toBeNull(); expect(api.result).not.toHaveBeenCalled();
});
it('preserves cached status on offline refresh and offers explicit recovery without submitting', async () => {
  refs = [row(0, 'processing')]; runtime.refresh.mockRejectedValue(new Error('offline'));
  await show(); await screen.findByRole('alert');
  expect(screen.getByText('Processing')).toBeTruthy();
  runtime.refresh.mockResolvedValue(null);
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh status' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(runtime.refresh).toHaveBeenLastCalledWith(refs[0], true); expect(api.result).not.toHaveBeenCalled();
});
it('requires delete confirmation and retains pending feedback after offline deletion', async () => {
  refs = [row(0)]; await show(); await screen.findByText('Notes 0');
  await fireEvent.press(screen.getByRole('button', { name: 'Delete cloud data' }));
  await screen.findByText('Delete cloud data?'); expect(runtime.remove).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); expect(runtime.remove).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete cloud data' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
  await screen.findByText('Deletion pending'); expect(runtime.remove).toHaveBeenCalledWith('request-0');
  expect(screen.queryByRole('button', { name: 'Delete cloud data' })).toBeNull();
});
it('opens a known pushed job after status read but never opens its result automatically', async () => {
  refs = [row(0,'succeeded')]; mockPush.target = { jobId: 'job-0', seq: 1 };
  await show(); await screen.findByText('Opened from notification');
  expect(runtime.refresh).toHaveBeenCalledWith(refs[0], true); expect(api.result).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await waitFor(() => expect(api.result).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
});
it('refuses unknown pushed jobs and missing source names fall back without leaking identifiers', async () => {
  mockPush.target = { jobId: 'foreign', seq: 2 }; features.documents.read.mockRejectedValue(new Error('missing'));
  await show(); await screen.findAllByText('Local document');
  await waitFor(() => expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('not on this device'), 'info'));
  expect(runtime.refresh).not.toHaveBeenCalled(); expect(api.result).not.toHaveBeenCalled();
});
it('does not refresh while backgrounded and resumes on foreground', async () => {
  let change!: (state: any) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { change = callback; return { remove: jest.fn() }; });
  refs = [row(0, 'queued')]; await show(); await screen.findByText('Queued');
  const count = runtime.refresh.mock.calls.length;
  await act(async () => { AppState.currentState = 'background'; change('background'); });
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh status' }));
  expect(runtime.refresh).toHaveBeenCalledTimes(count);
  await act(async () => { AppState.currentState = 'active'; change('active'); });
  await waitFor(() => expect(runtime.refresh.mock.calls.length).toBeGreaterThan(count));
});
it('shows translated empty state in the existing dark theme', async () => {
  refs = []; mockVietnamese = true; await show(true);
  await screen.findByText('Chưa có yêu cầu cloud trên máy này.');
  expect(screen.queryByRole('button', { name: /Xem tất cả/ })).toBeNull();
});

it('distinguishes checking and unreadable local status from an empty successful list', async () => {
  let reject!: (reason: Error) => void;
  runtime.list.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  await show(); expect(screen.getByLabelText('Checking status')).toBeTruthy();
  expect(screen.queryByText('No cloud requests on this device yet.')).toBeNull();
  await act(async () => reject(new Error('local storage unavailable')));
  await screen.findByRole('alert');
  expect(screen.queryByText('No cloud requests on this device yet.')).toBeNull();
});
it('keeps the focused target/source and controls accessible on a narrow large-font dark layout', async () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
  refs = Array.from({ length: 25 }, (_, i) => row(i)); mockPush.target = { jobId: 'job-24', seq: 3 };
  await show(true); await screen.findByText('Notes 24');
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  await fireEvent.press(screen.getByRole('button', { name: 'View all requests (25)' }));
  await screen.findByText('Notes 24'); expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  expect(api.result).not.toHaveBeenCalled();
});
it('does not erase an offline terminal refresh warning just because polling has no active jobs', async () => {
  let poll!: () => void;
  jest.spyOn(global, 'setInterval').mockImplementation(((callback: () => void) => { poll = callback; return 123; }) as any);
  refs = [row(0)]; runtime.refresh.mockRejectedValue(new Error('offline'));
  await show(); await screen.findByText('Notes 0');
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh status' }));
  await screen.findByRole('alert');
  await act(async () => { poll(); });
  expect(screen.getByRole('alert')).toBeTruthy();
});
