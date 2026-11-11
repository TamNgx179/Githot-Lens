import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { IntegratedChatScreen, IntegratedDocumentsScreen, NativeImport } from '../IntegratedFeatureScreens';
import { documentFixture, chatFixture } from '../../features/documents/tests/fixtures';
import { AppState } from 'react-native';
import { getDocumentAsync } from 'expo-document-picker';
import { DocumentsScreen } from '../../features/documents/screens/DocumentsScreen';
import type { RagIndexService } from '../../features/documents/services/rag-index-service';
jest.mock('../FeatureRuntimeProvider', () => ({ useLocalFeatures: () => mockContext,
  LocalFeatureBoundary: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../CloudJobsPanel', () => ({ CloudJobsPanel: () => null }));
jest.mock('../../features/calendar/screens/CalendarScreen', () => ({
  CalendarScreen: ({ externalReview }: { externalReview: { draft: { date: string } } }) => {
    const { Text } = require('react-native');
    return <Text>{externalReview.draft.date}</Text>;
  },
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../../modules/documents', () => ({ get LensDocuments() { return mockNative; } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system/legacy', () => ({ deleteAsync: jest.fn(async () => {}) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-id' }));
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockNotice }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const mockNavigate = jest.fn(), mockNotice = jest.fn();
let mockContext: any;
let mockNative: any = null;
let documents: ReturnType<typeof documentFixture>, chat: ReturnType<typeof chatFixture>;
beforeEach(() => {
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
it('mounts the real Chat UI and saves a question locally without asking consent or sending', async () => {
  await show(<IntegratedChatScreen />);
  await fireEvent.changeText(screen.getByPlaceholderText('Type a question'), 'Synthetic question');
  await fireEvent.press(screen.getByRole('button', { name: 'Save question' }));
  await waitFor(() => expect(screen.getByText('Saved · not sent')).toBeTruthy());
  expect(mockContext.requestConsent).not.toHaveBeenCalled();
  expect((await chat.service.list())).toHaveLength(1);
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
  await screen.findByText('2026-11-15');
  expect(await chat.service.list()).toEqual([]);
  expect(mockContext.requestCalendarDocument).not.toHaveBeenCalled();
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
