import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentImportPanel, type DocumentImportTools, type ImportFile } from '../components/DocumentImportPanel';
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
const file = (name: string, kind: ImportFile['kind'] = 'image'): ImportFile => ({ id: name, name, uri: `file:///cache/${name}`, kind, sizeBytes: 10 });
const importAll = jest.fn(), releaseFile = jest.fn(async () => {}), readText = jest.fn(async () => 'https://example.invalid/event'), saveText = jest.fn(async () => {}), opened = jest.fn();
const tools = { pickFiles: jest.fn(async () => []), releaseFile, readText, createController: () => ({ importAll, resume: jest.fn(), cancel: jest.fn() }) } as unknown as DocumentImportTools;
const scope = {}, pickerRef = { current: null };
const view = (sharedFiles: ImportFile[] | null) => <PaperProvider settings={{ icon: () => null }}><DocumentImportPanel tools={tools} scope={scope} pickerRef={pickerRef}
  onSettled={() => {}} saveText={saveText} sharedFiles={sharedFiles} onSharedFilesOpened={opened} /></PaperProvider>;
const ready = (files: ImportFile[]) => files.map(item => ({ fileId: item.id, name: item.name, status: 'ready', pagesDone: 1, documentId: `doc-${item.id}` }));
beforeEach(() => { importAll.mockImplementation(async (files: ImportFile[]) => ready(files)); });
afterEach(() => { cleanup(); jest.clearAllMocks(); });

it('lists every shared file and processes them only after confirmation', async () => {
  const files = [file('1.png'), file('2.png'), file('3.png')];
  await render(view(files));
  for (const item of files) expect(screen.getByText(item.name)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
  expect(opened).toHaveBeenCalledTimes(1); expect(importAll).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and process' }));
  expect(importAll).toHaveBeenCalledWith(files);
  await waitFor(() => expect(releaseFile).toHaveBeenCalledTimes(3));
  expect(screen.queryByText('Selected files')).toBeNull();
});
it('removes one file, and Cancel deletes the rest without processing', async () => {
  await render(view([file('1.png'), file('2.png')]));
  await fireEvent.press(screen.getByRole('button', { name: 'Remove 1.png' }));
  expect(releaseFile).toHaveBeenLastCalledWith('file:///cache/1.png'); expect(screen.getByText('2.png')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(releaseFile).toHaveBeenLastCalledWith('file:///cache/2.png'); expect(importAll).not.toHaveBeenCalled();
});
it('saves a shared link as plain text without processing it as a file', async () => {
  await render(view([file('Shared text.txt', 'text')]));
  expect(readText).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and process' }));
  await waitFor(() => expect(saveText).toHaveBeenCalledWith(expect.objectContaining({ kind: 'text' }), 'https://example.invalid/event'));
  expect(importAll).not.toHaveBeenCalled();
});
it('keeps a share that arrives during processing until the running import ends', async () => {
  let finish!: (value: unknown) => void;
  importAll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = [file('1.png')], next = [file('next.pdf', 'pdf')], rendered = await render(view(first));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and process' }));
  await rendered.rerender(view(next)); expect(opened).toHaveBeenCalledTimes(1);
  await act(async () => { finish(ready(first)); });
  await waitFor(() => expect(screen.getByText('next.pdf')).toBeTruthy());
  expect(opened).toHaveBeenCalledTimes(2); expect(releaseFile).not.toHaveBeenCalledWith('file:///cache/next.pdf');
});
it('releases finished files and keeps failed ones for retry', async () => {
  const files = [file('1.png'), file('2.png')];
  importAll.mockResolvedValueOnce([ready(files)[0], { fileId: '2.png', name: '2.png', status: 'failed', pagesDone: 0, errorCode: 'OCR_FAILED' }]);
  await render(view(files));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and process' }));
  await waitFor(() => expect(releaseFile).toHaveBeenCalledWith('file:///cache/1.png'));
  expect(releaseFile).not.toHaveBeenCalledWith('file:///cache/2.png');
});
