import React from 'react';
import { act, render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { IntegratedChatScreen, IntegratedDocumentsScreen, NativeImport } from '../IntegratedFeatureScreens';
import { documentFixture, chatFixture } from '../../features/documents/tests/fixtures';
import { AppState, BackHandler } from 'react-native';
import { getDocumentAsync } from 'expo-document-picker';
import { DocumentsScreen } from '../../features/documents/screens/DocumentsScreen';
import type { RagIndexService } from '../../features/documents/services/rag-index-service';
jest.mock('../FeatureRuntimeProvider', () => ({ useLocalFeatures: () => mockContext,
  LocalFeatureBoundary: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../CloudJobsPanel', () => ({ CloudJobsPanel: () => null }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, isFocused: () => mockChatFocused }), useRoute: () => ({ params: undefined }) }));
jest.mock('../../../modules/documents', () => ({ get LensDocuments() { return mockNative; } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ deleteAsync: jest.fn(async () => {}) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '123e4567-e89b-42d3-a456-426614174000' }));
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('../../shared/feedback/FeedbackProvider', () => ({
  ...jest.requireActual('../../shared/feedback/FeedbackProvider'),
  useFeedback: () => ({ show: mockNotice }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const mockNavigate = jest.fn(), mockNotice = jest.fn();
let mockChatFocused = true;
let mockContext: any;
let mockNative: any = null;
let documents: ReturnType<typeof documentFixture>, chat: ReturnType<typeof chatFixture>;
beforeEach(() => {
  mockChatFocused = true;
  documents = documentFixture(); chat = chatFixture();
  mockNative = null; AppState.currentState = 'active';
  mockContext = { features: { ...documents.identity, epoch: 1, chat: chat.service, documents: documents.service, documentStore: documents.store, onStop: () => () => {} }, requestConsent: jest.fn(async () => null),
    requestCalendarDocument: jest.fn(async () => {}), setRagSelection: jest.fn(), setOpenPage: jest.fn(), setCalendarReview: jest.fn(), integration: null };
});
it('connects picker inspection to local native processing and exposes saved progress without cloud upload', async () => {
  mockNative = {
    getCapabilities: () => ({ sdkInt: 36, ocr: true, pdfRender: true }), getAvailableStorageBytes: () => 1_000_000_000,
    getDeviceState: () => ({ totalRamBytes: 8_000_000_000, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' }),
    inspect: jest.fn(async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 1, checksum: 'a'.repeat(64) })),
    extractPage: jest.fn(async () => ({ page: 1, text: 'Synthetic OCR result', method: 'ocr' })), cancel: jest.fn(), release: jest.fn(async () => {}),
  };
  (getDocumentAsync as jest.Mock).mockResolvedValueOnce({ canceled: false, assets: [{ name: 'Synthetic.pdf', uri: 'file:///cache/picked.pdf', size: 100, mimeType: 'application/pdf' }] });
  await show(<NativeImport features={mockContext.features} onComplete={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Add file' }));
  await screen.findByText('Synthetic.pdf');
  await fireEvent.press(screen.getByRole('button', { name: 'Process on device' }));
  await waitFor(() => expect(mockNotice).toHaveBeenCalledWith('Documents saved on this device.', 'success'));
  expect((await documents.service.list())[0]).toMatchObject({ status: 'ready', pages: [{ page: 1, text: 'Synthetic OCR result', method: 'ocr' }] });
  expect(mockNative.release).toHaveBeenCalledTimes(2);
  expect(mockContext.requestConsent).not.toHaveBeenCalled();
});
afterEach(() => { cleanup(); documents.close(); chat.close(); jest.clearAllMocks(); });
const show = (component: React.ReactNode) => render(<PaperProvider settings={{ icon: () => null }}>{component}</PaperProvider>);
it('closes the document picker with its header icon and keeps the composer text', async () => {
  await show(<IntegratedChatScreen />);
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Keep this question');
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Choose a Lens document' }));
  await screen.findByText('Lens documents');
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Close document picker' }));
  expect(screen.queryByText('Lens documents')).toBeNull();
  expect(screen.getByLabelText('Question')).toHaveDisplayValue('Keep this question');
});
it.each(['google', 'device'] as const)('uses the already-selected %s destination without asking again', async destination => {
  const conversation = await chat.service.create();
  const turn = await chat.service.queue(conversation.id, 'Meeting tomorrow at nine');
  const saved = await chat.service.read(conversation.id);
  await chat.store.replace({ ...saved, revision: saved.revision + 1, turns: [{ ...turn, status: 'complete', answer: 'Here is your draft.',
    toolProposals: [{ callId: 'proposal-1', name: 'propose_calendar_draft', arguments: { title: 'Meeting', date: '2026-12-25', start: '09:00', end: '10:00', destination } }] }] }, saved.revision);
  await show(<IntegratedChatScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Meeting tomorrow at nine' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Review calendar draft' }));
  await waitFor(() => expect(mockContext.setCalendarReview).toHaveBeenCalledWith(expect.objectContaining({ destination, requiresConfirmation: true })));
  expect(mockNavigate).toHaveBeenCalledWith('Calendar');
  expect(screen.queryByText('Where should this event go?')).toBeNull();
});
it('uses the real tab focus boundary before consuming Back for the Chat tools menu', async () => {
  const handlers = new Set<() => boolean | null | undefined>();
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const invoke = () => handler({ type: 'hardwareBackPress', timeStamp: Date.now() });
    handlers.add(invoke);
    return { remove: () => { handlers.delete(invoke); } };
  });
  try {
    await show(<IntegratedChatScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
    mockChatFocused = false;
    expect([...handlers].some(handler => handler() === true)).toBe(false);
    expect(screen.getByRole('button', { name: 'Create calendar event' })).toBeTruthy();
    mockChatFocused = true;
    await act(async () => { expect([...handlers].some(handler => handler() === true)).toBe(true); });
    expect(screen.queryByRole('button', { name: 'Create calendar event' })).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockContext.requestConsent).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});
it('records the message and keeps it pending when send consent is declined', async () => {
  await show(<IntegratedChatScreen />);
  await fireEvent.changeText(screen.getByPlaceholderText('Message Lens'), 'Synthetic question');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(screen.getByText('Not sent. Check your connection.')).toBeTruthy());
  expect(mockContext.requestConsent).toHaveBeenCalledTimes(1);
  expect((await chat.service.list())).toHaveLength(1);
});
it('opens device and library entry points from the composer and recognises the calendar slash command', async () => {
  await show(<IntegratedChatScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  expect(screen.getByRole('button', { name: 'Choose a device file' })).toBeDisabled();
  await documents.service.importText('Lens test document', 'Local-only test text');
  await fireEvent.press(screen.getByRole('button', { name: 'Choose a Lens document' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Lens test document' }));
  expect(mockContext.setRagSelection).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lens test document', pages: [1] }));
  expect(mockNavigate).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Question'), '/lich');
  expect(screen.getByText('Create event')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Question'), '/lich Team sync Friday');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(mockContext.requestConsent).toHaveBeenCalledWith(expect.any(String),
    expect.objectContaining({ prompt: expect.stringContaining('Team sync Friday') })));
  expect(screen.getByText('Team sync Friday')).toBeTruthy();
  expect((await chat.service.list())[0]?.title).toBe('Team sync Friday');
});
it('opens the device picker from an empty Lens library without losing the question or changing tabs', async () => {
  const pickFiles = jest.fn(async () => []);
  mockContext.integration = { native: { importTools: { pickFiles,
    createController: () => ({ importAll: jest.fn(), resume: jest.fn(), cancel: jest.fn() }) } }, online: null };
  await show(<IntegratedChatScreen />);
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Keep my question');
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Choose a Lens document' }));
  expect(await screen.findByText('No ready documents.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Choose file from device' }));
  await waitFor(() => expect(pickFiles).toHaveBeenCalledWith(true));
  expect(screen.queryByText('No ready documents.')).toBeNull();
  expect(screen.getByLabelText('Question')).toHaveDisplayValue('Keep my question');
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockContext.requestConsent).not.toHaveBeenCalled();
});
it('opens the device file prompt on the first Documents mount without picking until confirmed', async () => {
  const pickFiles = jest.fn(async () => []);
  await show(<DocumentsScreen service={documents.service} chatFileRequest="first-file"
    importTools={{ pickFiles, createController: jest.fn() }} />);
  expect(await screen.findByText('Allow access to selected files?')).toBeTruthy();
  expect(pickFiles).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to file picker' }));
  expect(pickFiles).toHaveBeenCalledTimes(1);
});
it('creates a project in a modal, disables blank names and discards cancelled input', async () => {
  await show(<IntegratedChatScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'New project' }));
  expect(screen.getByLabelText('New project name')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New project' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Create project' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('New project name'), 'Discarded');
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(await chat.service.listProjects()).toEqual([]);
  await fireEvent.press(screen.getByRole('button', { name: 'New project' }));
  expect(screen.getByRole('button', { name: 'Create project' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('New project name'), 'Lens review');
  await fireEvent.press(screen.getByRole('button', { name: 'Create project' }));
  expect(await screen.findByText('Lens review')).toBeTruthy();
  expect(await chat.service.listProjects()).toEqual(['Lens review']);
});
it('keeps text import usable without native OCR and never converts document selection to ordinary chat', async () => {
  await documents.service.importText('Synthetic notes', 'Event: Team meeting\n15/11/2026 09:00-10:00');
  await show(<IntegratedDocumentsScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  expect(screen.getByText('File import is not available yet.')).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: 'Synthetic notes' }));
  expect(screen.getByRole('button', { name: 'Delete document' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Use document' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'View document' }));
  expect(screen.queryByRole('button', { name: 'Document options' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Use pages' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Draft an event' }));
  await waitFor(() => expect(mockContext.requestCalendarDocument).toHaveBeenCalledTimes(1));
  expect(mockContext.requestCalendarDocument).toHaveBeenCalledWith(expect.objectContaining({
    text: 'Event: Team meeting\n15/11/2026 09:00-10:00',
  }));
  expect(mockNavigate).not.toHaveBeenCalled(); expect(await chat.service.list()).toEqual([]);
  expect(mockContext.requestConsent).not.toHaveBeenCalled();
});
it('opens text entry on demand without configured adapters', async () => {
  mockNative = { getCapabilities: () => ({ sdkInt: 36, ocr: true, pdfRender: true }) };
  await show(<IntegratedDocumentsScreen />);
  expect(screen.getByText('Paste text')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Paste text' }));
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add file' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Process on device' })).toBeNull();
  expect(screen.queryByText('Cloud processing')).toBeNull();
});
it('lets one document feed Calendar or Chat only after the user chooses a task', async () => {
  const file = await documents.service.importText('Shared notes', 'Public selected text');
  const onSelectedContent = jest.fn(), onAskDocument = jest.fn(), requestConsent = jest.fn();
  const service = { state: async () => ({ phase: 'ready' }), canAsk: jest.fn(async () => true),
    subscribe: () => () => {}, cancel: () => {} } as unknown as RagIndexService;
  await show(<DocumentsScreen inlineLibrary service={documents.service} onSelectedContent={onSelectedContent}
    onAskDocument={onAskDocument} ragTools={{ service, requestConsent }} />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Shared notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'View document' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Use pages' }));
  expect(screen.queryByText('1 page selected')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Draft an event' }));
  expect(onSelectedContent).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Draft a calendar event' }));
  expect(onSelectedContent).toHaveBeenCalledWith(expect.objectContaining({ documentId: file.id }));
  await fireEvent.press(await screen.findByRole('button', { name: 'View document' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Use pages' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Ask in Chat' }));
  expect(onAskDocument).toHaveBeenCalledWith(expect.objectContaining({ documentId: file.id }));
  expect(requestConsent).not.toHaveBeenCalled();
});
it('mounts Thanh native import panel through root-supplied tools without uploading', async () => {
  const pickFiles = jest.fn(async () => []);
  mockContext.integration = { native: { importTools: { pickFiles, createController: () => ({ importAll: jest.fn(), resume: jest.fn(), cancel: jest.fn() }) } }, online: null };
  await show(<IntegratedDocumentsScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  expect(pickFiles).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(pickFiles).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to file picker' }));
  expect(pickFiles).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('header', { name: 'Documents' })).toBeTruthy();
  expect(screen.getByText('Paste text')).toBeTruthy(); expect(mockContext.requestConsent).not.toHaveBeenCalled();
});
