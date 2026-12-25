import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import type { DocumentImportTools } from '../components/DocumentImportPanel';
import { DocumentImportController } from '../services/document-import-controller';
import { DocumentProcessor } from '../services/document-processor';
import { documentFixture, healthyDevice, nativeSource } from './fixtures';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (_en: string, vi: string) => vi }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

it('lists a document stopped mid-way and continues it from the first unsaved page', async () => {
  const setup = documentFixture();
  // The app died after page 2 of 5; the next start turns the record into `partial`.
  const now = 1000;
  await setup.store.insert({ id: 'scan', ownerId: 'owner-a', name: 'De cuong.pdf', kind: 'pdf', version: 1, revision: 1, status: 'processing',
    pages: [1, 2].map(page => ({ page, text: `Đã lưu trang ${page}`, method: 'ocr' as const })), pageCount: 5, nextPage: 3,
    createdAt: now, updatedAt: now, sourceChecksum: 'a'.repeat(64) });
  await setup.service.recover();
  const source = nativeSource(5);
  const tools: DocumentImportTools = {
    pickFiles: async () => [{ id: 'picked', name: 'De cuong.pdf', uri: 'content://synthetic/scan', kind: 'pdf', sizeBytes: 100, pdfPages: 5 }],
    createController: onChange => new DocumentImportController({
      session: setup.identity, onChange, createSource: () => source, availableStorageBytes: () => 5e9,
      createProcessor: onProgress => new DocumentProcessor({ store: setup.store, session: setup.identity, onProgress,
        createId: () => 'unused', now: () => 1000, wait: async () => {}, sampleDevice: async () => ({ ...healthyDevice }) }),
    }),
  };
  await render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen inlineLibrary service={setup.service} importTools={tools} /></PaperProvider>);

  await fireEvent.press(await screen.findByRole('button', { name: 'De cuong.pdf' }));
  expect(screen.getByText('Chưa xong, đã xử lý 2/5 trang')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tiếp tục nhập tệp' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Mở trình chọn tệp' }));
  await waitFor(async () => expect((await setup.service.read('scan')).status).toBe('ready'));
  const document = await setup.service.read('scan');
  expect(document.pages.map(item => item.page)).toEqual([1, 2, 3, 4, 5]);
  expect(document.pages[0].text).toBe('Đã lưu trang 1');
  expect((source.extractPage as jest.Mock).mock.calls.map(call => call[0])).toEqual([3, 4, 5]);
  await waitFor(() => expect(screen.getByText('5 trang')).toBeTruthy());
});
