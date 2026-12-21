import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentImportPanel, type DocumentImportTools } from '../components/DocumentImportPanel';
import { DocumentImportController, type PickedFile } from '../services/document-import-controller';
import { DocumentProcessor, type NativeDocumentSource } from '../services/document-processor';
import type { DeviceState } from '../services/device-policy';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';
import { cloneDocument, DocumentError, type DocumentStore, type LocalDocument } from '../types/document.types';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));

const healthy: DeviceState = { foreground: true, totalRamBytes: 8e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' };
const snapshot = (state: DeviceState): DeviceStatusSnapshot => ({ state, availableStorageBytes: 5e9, network: { connected: true, transport: 'wifi', metered: false } });
const file: PickedFile = { id: 'one', name: 'Big.pdf', uri: 'content://synthetic/one', kind: 'pdf', sizeBytes: 100, pdfPages: 2 };

function setup(options: { device?: () => DeviceState; source?: Partial<NativeDocumentSource>; createSourceError?: string } = {}) {
  const saved = new Map<string, LocalDocument>();
  const store: DocumentStore = {
    list: async () => [...saved.values()].map(cloneDocument),
    get: async (_owner, id) => saved.has(id) ? cloneDocument(saved.get(id)!) : null,
    insert: async (doc) => { saved.set(doc.id, cloneDocument(doc)); },
    replace: async (doc, revision) => { if (saved.get(doc.id)?.revision !== revision) return false; saved.set(doc.id, cloneDocument(doc)); return true; },
    delete: async (_owner, id) => { saved.delete(id); }, deleteAll: async () => { saved.clear(); },
  };
  const source: NativeDocumentSource = {
    inspect: async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 2, checksum: 'a'.repeat(64) }),
    extractPage: jest.fn(async (page: number) => ({ page, text: `Text ${page}`, method: 'ocr' as const })),
    release: jest.fn(async () => {}), ...options.source,
  };
  const tools: DocumentImportTools = {
    pickFiles: jest.fn(async () => [file]),
    createController: (onChange) => new DocumentImportController({
      session: { ownerId: 'owner-a', isCurrent: () => true }, onChange, availableStorageBytes: () => 5e9,
      createSource: () => { if (options.createSourceError) throw new DocumentError(options.createSourceError); return source; },
      createProcessor: (onProgress) => new DocumentProcessor({ store, session: { ownerId: 'owner-a', isCurrent: () => true }, onProgress,
        createId: () => 'document-1', now: () => 1000, wait: async () => {}, sampleDevice: async () => ({ ...(options.device?.() ?? healthy) }) }),
    }),
  };
  return { tools, source };
}

async function importFile(tools: DocumentImportTools, readDeviceStatus?: () => Promise<DeviceStatusSnapshot>) {
  await render(<PaperProvider settings={{ icon: () => null }}>
    <DocumentImportPanel tools={tools} scope={{}} onSettled={jest.fn()} readDeviceStatus={readDeviceStatus} deviceCheckMs={20} />
  </PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
}

const anyRecoveryButton = () => screen.queryAllByRole('button', { name: /^(Continue|Continue after cooling down|Try again|Process|Choose file again)$/ });

it('explains a hot device clearly and keeps Continue off until a reading says it cooled down', async () => {
  let thermal: DeviceState['thermal'] = 'severe';
  const { tools, source } = setup({ device: () => ({ ...healthy, thermal }) });
  const read = jest.fn(async () => snapshot({ ...healthy, thermal }));
  await importFile(tools, read);
  await waitFor(() => expect(screen.getByText('Device is too hot. Processing paused to protect it; continue after it cools down.')).toBeTruthy());
  expect(source.extractPage).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Continue after cooling down' });
  expect(button).toBeDisabled();
  thermal = 'none';
  await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
});

it('offers no retry for a file that can never be processed', async () => {
  const { tools } = setup({ createSourceError: 'FILE_TOO_LARGE' });
  await importFile(tools);
  await waitFor(() => expect(screen.getByText('File is larger than 25 MB. Choose a smaller file.')).toBeTruthy());
  expect(anyRecoveryButton()).toHaveLength(0);
  expect(screen.queryByText(/Saved pages/)).toBeNull();
});

it('offers Try again for a transient recognition failure', async () => {
  let calls = 0;
  const { tools } = setup({ source: { extractPage: jest.fn(async (page: number) => {
    if (calls++ === 0) throw new DocumentError('OCR_FAILED');
    return { page, text: `Text ${page}`, method: 'ocr' as const };
  }) } });
  await importFile(tools);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
});

it('names a background pause as such, not as a device problem, and lets the user continue', async () => {
  const { tools } = setup({ device: () => ({ ...healthy, foreground: false }) });
  await importFile(tools, async () => snapshot(healthy));
  await waitFor(() => expect(screen.getByText('Paused while Lens was in the background. Saved pages are kept.')).toBeTruthy());
  expect(screen.queryByText(/too hot/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
});
