import React, { useState } from 'react';
import { AppState } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Button, PaperProvider, Text } from 'react-native-paper';
import { useFeatureIntegration } from '../use-feature-integration';
import { documentFixture, chatFixture } from '../../features/documents/tests/fixtures';
jest.mock('../../features/auth/context/AuthProvider', () => ({ useAuth: () => ({ manager: mockManager }) }));
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: mockTranslate }) }));
jest.mock('../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => mockFeedback }));
jest.mock('../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo/fetch', () => ({ fetch: (...args: any[]) => mockFetch(...args) }));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-consent', digestStringAsync: async () => 'a'.repeat(64), CryptoDigestAlgorithm: { SHA256: 'SHA256' } }));
jest.mock('../native-feature-tools', () => ({ nativeFeatureTools: () => ({ dispose: jest.fn(), importTools: {}, readDeviceStatus: jest.fn(), writeText: jest.fn(), deleteFile: jest.fn() }) }));
jest.mock('../local-storage', () => ({ localFeatures: { references: () => ({ list: async () => [], put: async () => {}, remove: async () => {} }) } }));
const mockTranslate = (en: string) => en, mockFeedback = { show: jest.fn() }, mockManager = { authorized: async (action: (token: string) => unknown) => action('synthetic-token') };
const mockFetch = jest.fn();
let documents: ReturnType<typeof documentFixture>, chat: ReturnType<typeof chatFixture>, features: any;
let cap: any;
let selectedText = 'Public meeting text';
let onBackground: ((state: string) => void) | undefined;
const turn = { id: 'turn', requestId: 'request', prompt: 'Synthetic public prompt', answer: '', status: 'queued' as const, createdAt: 0 };
function Harness() {
  const root = useFeatureIntegration(features), [result, setResult] = useState('idle');
  return <><Button onPress={() => { void root.requestConsent('conversation', turn).then(value => setResult(value ? `accepted:${value.dataClass}` : 'declined')); }}>Request AI consent</Button>
    <Button onPress={() => { void root.requestConsent('conversation', turn, { directTextSend: true }).then(value => setResult(value ? `accepted:${value.dataClass}` : 'declined')); }}>Send private text</Button>
    <Button onPress={() => { void root.requestCalendarDocument({ documentId: 'doc', version: 1, text: selectedText, pages: [{ page: 1, text: selectedText }] } as any); }}>Request calendar extraction</Button>
    <Button onPress={() => { void root.requestIndexConsent({ documentId: 'doc', version: 1, text: 'Public source', pages: [{ page: 1, text: 'Public source' }] } as any).then(value => setResult(value ? 'index-accepted' : 'index-declined')); }}>Request index consent</Button>
    <Text>{result}</Text>{root.consentDialog}</>;
}
beforeEach(() => {
  documents = documentFixture(); chat = chatFixture(); AppState.currentState = 'active';
  selectedText = 'Public meeting text';
  features = { ...documents.identity, epoch: 1, documents: documents.service, chat: chat.service, onStop: () => () => {} };
  process.env.EXPO_PUBLIC_API_URL = 'https://example.invalid';
  cap = { version: 1, chat: true, privateChat: false, ragIndex: false, ragAnswer: false, provider: { id: 'fake', model: 'synthetic', blocked: false }, disclosureVersion: 'integration-v1' };
  mockFetch.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.endsWith('/document-jobs/capabilities')
    ? { version: 1, available: true, intakeAvailable: true, mediaTypes: ['text/plain'], purposeSupport: Object.fromEntries(['extract-text', 'calendar-draft', 'rag-index'].map(purpose => [purpose,
      { configured: true, workerReady: true, available: true, reason: 'ready' }])) } : cap }));
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { onBackground = callback as any; return { remove: jest.fn() }; });
});
afterEach(() => { cleanup(); documents.close(); chat.close(); jest.restoreAllMocks(); jest.clearAllMocks(); delete process.env.EXPO_PUBLIC_API_URL; });
const show = () => render(<PaperProvider settings={{ icon: () => null }}><Harness /></PaperProvider>);
it('uses the Send action as consent when private chat is supported', async () => {
  cap.privateChat = true; await show();
  await fireEvent.press(screen.getByRole('button', { name: 'Send private text' }));
  expect(await screen.findByText('accepted:private')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
});
it('keeps public attestation when private chat is unavailable', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Send private text' }));
  expect(await screen.findByRole('checkbox')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Agree and send' })).toBeDisabled();
});
it('does not send anything on mount; consent shows provider and prompt, decline sends no mutation', async () => {
  await show(); expect(mockFetch).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText(/fake \/ synthetic/); expect(screen.getByText(/Synthetic public prompt/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); await screen.findByText('declined');
  expect(mockFetch).toHaveBeenCalledTimes(1); expect(mockFetch.mock.calls[0][1].method).toBe('GET');
});
it('requires explicit demo/public attestation for ineligible private provider and resolves exact consent', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText(/fake \/ synthetic/);
  expect(screen.getByRole('button', { name: 'Agree and send' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'All content/history is public or synthetic; no private data' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and send' })); await screen.findByText('accepted:demo');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
it('uses private classification only when the server permits it', async () => {
  cap.privateChat = true; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText(/fake \/ synthetic/); expect(screen.queryByRole('checkbox')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and send' })); await screen.findByText('accepted:private');
});
it('refuses missing capability without opening a consent or sending a request mutation', async () => {
  cap.chat = false; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText('declined'); expect(mockFeedback.show).toHaveBeenCalledWith(expect.stringContaining('not configured or eligible'), 'info');
  expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
});
it('cancels an open consent on background rather than authorizing later', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' })); await screen.findByText(/fake \/ synthetic/);
  await act(async () => { AppState.currentState = 'background'; onBackground?.('background'); });
  await screen.findByText('declined'); expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
});
it('calendar extraction requires its own exact-text provider disclosure and cancel never uploads', async () => {
  cap.calendarDraft = true; cap.provider = { id: 'gemini', model: 'test', blocked: false };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request calendar extraction' }));
  await screen.findByText('Extract calendar drafts'); await screen.findByText(/Public meeting text/);
  expect(screen.getByRole('button', { name: 'Agree and send' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(mockFetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
});
it('groups calendar extraction metadata and selected text separately from acknowledgement', async () => {
  cap.calendarDraft = true; cap.provider = { id: 'gemini', model: 'test', blocked: false };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request calendar extraction' }));
  await screen.findByText('Extract calendar drafts');
  expect(screen.getByText('Selected text')).toBeTruthy();
  expect(screen.getByText('Send to gemini / test')).toBeTruthy();
  expect(screen.getByText('Public meeting text')).toBeTruthy();
  expect(screen.queryByText('AI provider')).toBeNull();
  expect(screen.getByText('Up to 5 events. 1 cloud job. Review before saving.')).toBeTruthy();
  expect(screen.getByText('Public or synthetic content, with no private data.')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'All content/history is public or synthetic; no private data' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Agree and send' })).toBeDisabled();
});
it('expands long calendar text without consenting or uploading and resets expansion on reopening', async () => {
  cap.calendarDraft = true;
  selectedText = 'Public synthetic meeting source. '.repeat(12);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request calendar extraction' }));
  const expand = await screen.findByRole('button', { name: 'Read full text' });
  expect(expand.props.accessibilityState.expanded).toBe(false);
  await fireEvent.press(expand);
  expect(screen.getByRole('button', { name: 'Show less' }).props.accessibilityState.expanded).toBe(true);
  expect(screen.getByRole('button', { name: 'Agree and send' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Request calendar extraction' }));
  expect(await screen.findByRole('button', { name: 'Read full text' })).toBeTruthy();
  expect(screen.getByRole('checkbox').props.accessibilityState.checked).toBe(false);
  expect(mockFetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
});
it('does not request index consent or upload when only another cloud purpose is ready', async () => {
  cap.ragIndex = true;
  mockFetch.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.endsWith('/document-jobs/capabilities')
    ? { version: 1, available: true, intakeAvailable: true, mediaTypes: ['text/plain'], purposeSupport: Object.fromEntries(['extract-text', 'calendar-draft', 'rag-index'].map(purpose => [purpose,
      { configured: purpose === 'calendar-draft', workerReady: purpose === 'calendar-draft', available: purpose === 'calendar-draft', reason: purpose === 'calendar-draft' ? 'ready' : 'unsupported' }])) } : cap }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request index consent' }));
  await screen.findByText('index-declined');
  expect(screen.queryByText('Index demo document')).toBeNull();
  expect(mockFetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
});
