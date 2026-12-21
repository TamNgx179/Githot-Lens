import React, { useState } from 'react';
import { AppState } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Button, PaperProvider, Text } from 'react-native-paper';
import { useFeatureIntegration } from '../use-feature-integration';
import { documentFixture, chatFixture } from '../../features/documents/tests/fixtures';
import { RagIndexService } from '../../features/documents/services/rag-index-service';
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
const mockIssued = jest.fn();
function Harness() {
  const root = useFeatureIntegration(features), [result, setResult] = useState('idle');
  return <><Button onPress={() => { void root.requestConsent('conversation', turn).then(value => setResult(value ? `accepted:${value.dataClass}` : 'declined')); }}>Request AI consent</Button>
    <Button onPress={() => { void root.requestConsent('conversation', { ...turn, history: [{ role: 'user', text: 'Earlier question' }, { role: 'assistant', text: 'Earlier answer' }],
      rag: { documentId: 'document-123', version: 2, name: 'Notes', pages: [1, 3] } }).then(value => { mockIssued(value); setResult(value ? `accepted:${value.dataClass}` : 'declined'); }); }}>Send document question</Button>
    <Button onPress={() => { void root.prepareChatDocument({ documentId: 'doc-1', version: 1, name: 'Notes', pages: [1] }).then(value => setResult(value ? 'document-ready' : 'document-kept')); }}>Prepare document</Button>
    <Button onPress={root.cancelDocumentPreparation}>Stop preparation</Button>
    <Button onPress={() => { void root.requestConsent('conversation', { ...turn, prompt: 'Create an event today at 19:00' }).then(value => setResult(value ? `accepted:${value.dataClass}` : 'declined')); }}>Send calendar message</Button>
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
it('sends calendar messages directly and never opens a second approval dialog', async () => {
  cap.privateChat = true; await show();
  await fireEvent.press(screen.getByRole('button', { name: 'Send calendar message' }));
  expect(await screen.findByText('accepted:private')).toBeTruthy();
  expect(screen.queryByText('Review sending to AI')).toBeNull();
  expect(mockFetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
});
it('issues private document-question consent bound to history, source pages and provider without a modal', async () => {
  cap.privateChat = true; cap.ragAnswer = true;
  const canAsk = jest.spyOn(RagIndexService.prototype, 'canAsk').mockResolvedValue(true);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Send document question' }));
  await screen.findByText('accepted:private');
  expect(canAsk).toHaveBeenCalledWith('document-123', 2, [1, 3]);
  expect(mockIssued).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'fake', dataClass: 'private', history: [
    { role: 'user', text: 'Earlier question' }, { role: 'assistant', text: 'Earlier answer' }], rag: { documentId: 'document-123', version: 2, name: 'Notes', pages: [1, 3] } }));
  expect(screen.queryByRole('checkbox')).toBeNull();
});
it('prepares only the explicitly selected pages, then waits for the accepted index before sending', async () => {
  await documents.service.importText('Notes', 'Synthetic source for indexing');
  Object.assign(cap, { privateChat: true, ragIndex: true, ragAnswer: true });
  let ready = false;
  jest.spyOn(RagIndexService.prototype, 'canAsk').mockImplementation(async () => ready);
  jest.spyOn(RagIndexService.prototype, 'state').mockResolvedValue({ documentId: 'doc-1', version: 1, phase: 'not_indexed' });
  const index = jest.spyOn(RagIndexService.prototype, 'index').mockResolvedValue({ documentId: 'doc-1', version: 1, phase: 'indexing', pages: [1] });
  jest.spyOn(RagIndexService.prototype, 'refresh').mockImplementation(async () => { ready = true; return { documentId: 'doc-1', version: 1, phase: 'ready', pages: [1] }; });
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Prepare document' }));
  await screen.findByText('Index demo document');
  expect(index).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and send' }));
  await screen.findByText('document-ready');
  expect(index).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'doc-1', version: 1, pages: [1] }));
});
it('cancels document preparation before disclosure acceptance without indexing or losing local data', async () => {
  await documents.service.importText('Notes', 'Synthetic selected text');
  Object.assign(cap, { privateChat: true, ragIndex: true, ragAnswer: true });
  jest.spyOn(RagIndexService.prototype, 'canAsk').mockResolvedValue(false);
  jest.spyOn(RagIndexService.prototype, 'state').mockResolvedValue({ documentId: 'doc-1', version: 1, phase: 'not_indexed' });
  const index = jest.spyOn(RagIndexService.prototype, 'index');
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Prepare document' }));
  await screen.findByText('Index demo document');
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('document-kept');
  expect(index).not.toHaveBeenCalled();
  expect(await documents.service.list()).toHaveLength(1);
});
it('refuses private-ineligible providers without pretending the content is public or opening a repeated dialog', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Send private text' }));
  expect(await screen.findByText('declined')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(mockFeedback.show).toHaveBeenCalledWith('This AI connection does not support private messages.', 'info');
});
it('does not offer to relabel a private message when the provider is ineligible', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Send private text' }));
  expect(await screen.findByText('declined')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
});
it('does not send on mount; an explicit eligible Send creates consent without a second modal', async () => {
  await show(); expect(mockFetch).not.toHaveBeenCalled();
  cap.privateChat = true;
  await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText('accepted:private');
  expect(screen.queryByText('Review sending to AI')).toBeNull();
  expect(mockFetch).toHaveBeenCalledTimes(1); expect(mockFetch.mock.calls[0][1].method).toBe('GET');
});
it('refuses the ineligible provider without exposing a public-attestation bypass', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText('declined');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
it('uses private classification only when the server permits it', async () => {
  cap.privateChat = true; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText('accepted:private'); expect(screen.queryByRole('checkbox')).toBeNull();
});
it('refuses missing capability without opening a consent or sending a request mutation', async () => {
  cap.chat = false; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request AI consent' }));
  await screen.findByText('declined'); expect(mockFeedback.show).toHaveBeenCalledWith(expect.stringContaining('not configured or eligible'), 'info');
  expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
});
it('cancels an open consent on background rather than authorizing later', async () => {
  cap.ragIndex = true;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Request index consent' })); await screen.findByText(/Public source/);
  await act(async () => { AppState.currentState = 'background'; onBackground?.('background'); });
  await screen.findByText('index-declined'); expect(screen.queryByRole('button', { name: 'Agree and send' })).toBeNull();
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
  expect(screen.getByText('AI processing by gemini')).toBeTruthy();
  expect(screen.queryByText('Send to gemini / test')).toBeNull();
  expect(screen.getByText('Public meeting text')).toBeTruthy();
  expect(screen.queryByText('AI provider')).toBeNull();
  expect(screen.getByText('Review the suggested dates and times before saving.')).toBeTruthy();
  expect(screen.queryByText(/cloud job/)).toBeNull();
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
