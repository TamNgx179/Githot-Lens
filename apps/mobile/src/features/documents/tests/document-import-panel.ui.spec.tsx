import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentImportPanel, type DocumentImportTools } from '../components/DocumentImportPanel';
import { DocumentImportController, type PickedFile } from '../services/document-import-controller';
import { DocumentProcessor, type NativeDocumentSource } from '../services/document-processor';
import { cloneDocument, type DocumentStore, type LocalDocument } from '../types/document.types';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));

const file = (id: string): PickedFile => ({ id, name: `${id}.pdf`, uri: `content://synthetic/${id}`, kind: 'pdf', sizeBytes: 100, pdfPages: 2 });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function fixture() {
  const saved = new Map<string, LocalDocument>();
  const store: DocumentStore = {
    list: async () => [...saved.values()].map(cloneDocument),
    get: async (_owner, id) => saved.has(id) ? cloneDocument(saved.get(id)!) : null,
    insert: async (doc) => { saved.set(doc.id, cloneDocument(doc)); },
    replace: async (doc, revision) => {
      if (saved.get(doc.id)?.revision !== revision) return false;
      saved.set(doc.id, cloneDocument(doc)); return true;
    },
    delete: async (_owner, id) => { saved.delete(id); }, deleteAll: async () => { saved.clear(); },
  };
  let foreground = true;
  let id = 0;
  const release = jest.fn(async () => {});
  const extract = jest.fn(async (page: number) => ({ page, text: `Text ${page}`, method: 'ocr' as const }));
  const source: NativeDocumentSource = {
    inspect: async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 2, checksum: 'a'.repeat(64) }),
    extractPage: extract, release,
  };
  const picked = jest.fn(async () => [file('one')]);
  const createSource = jest.fn(() => source);
  const tools: DocumentImportTools = {
    pickFiles: picked,
    createController: (onChange) => new DocumentImportController({
      session: { ownerId: 'owner-a', isCurrent: () => true }, onChange, createSource,
      availableStorageBytes: () => 5e9,
      createProcessor: (onProgress) => new DocumentProcessor({
        store, session: { ownerId: 'owner-a', isCurrent: () => true }, onProgress,
        createId: () => `document-${++id}`, now: () => 1000, wait: async () => {},
        sampleDevice: async () => ({ foreground, totalRamBytes: 8e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' }),
      }),
    }),
  };
  return { tools, saved, extract, release, picked, createSource, pause: () => { foreground = false; }, resume: () => { foreground = true; } };
}

const scope = {};
const show = (tools: DocumentImportTools, onSettled = jest.fn()) => render(
  <PaperProvider settings={{ icon: () => null }}><DocumentImportPanel tools={tools} scope={scope} onSettled={onSettled} /></PaperProvider>,
);

it('imports picked PDF pages locally and refreshes the document list after completion', async () => {
  const setup = fixture(); const settled = jest.fn();
  await show(setup.tools, settled);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(screen.getByText(' · 2/2 pages')).toBeTruthy();
  expect([...setup.saved.values()][0].pages.map((page) => page.text)).toEqual(['Text 1', 'Text 2']);
  expect(setup.release).toHaveBeenCalledTimes(1);
  expect(settled).toHaveBeenCalledTimes(1);
});

it('treats picker cancellation as no import', async () => {
  const setup = fixture(); setup.picked.mockResolvedValueOnce([]);
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  expect(setup.createSource).not.toHaveBeenCalled();
  expect(setup.saved.size).toBe(0);
});

it('shows batch admission errors without starting extraction', async () => {
  const setup = fixture(); setup.picked.mockResolvedValueOnce(['a', 'b', 'c', 'd'].map(file));
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Check file count, size and page limits.')).toBeTruthy());
  expect(setup.createSource).not.toHaveBeenCalled(); expect(setup.saved.size).toBe(0);
});

it('resumes a paused document explicitly without duplicating its saved record', async () => {
  const setup = fixture(); setup.pause();
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Paused')).toBeTruthy());
  expect(setup.extract).not.toHaveBeenCalled(); expect(setup.saved.size).toBe(1);
  setup.resume();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(setup.saved.size).toBe(1); expect(setup.extract).toHaveBeenCalledTimes(2);
});

it('never imports a late picker result after the document session changes', async () => {
  const setup = fixture(); const picked = deferred<PickedFile[]>();
  setup.picked.mockReturnValueOnce(picked.promise);
  const view = await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await view.rerender(<PaperProvider><DocumentImportPanel tools={setup.tools} scope={{}} onSettled={() => {}} /></PaperProvider>);
  await act(async () => { picked.resolve([file('late')]); });
  expect(setup.createSource).not.toHaveBeenCalled(); expect(setup.saved.size).toBe(0);
});

it('honors stop while the picker is open and does not process its eventual selection', async () => {
  const setup = fixture(); const picked = deferred<PickedFile[]>();
  setup.picked.mockReturnValueOnce(picked.promise);
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Stop after this page' }));
  await act(async () => { picked.resolve([file('stopped')]); });
  expect(setup.createSource).not.toHaveBeenCalled(); expect(setup.saved.size).toBe(0);
});

it('keeps waiting files visible after explicitly resuming the first file in a paused batch', async () => {
  const setup = fixture(); setup.pause(); setup.picked.mockResolvedValueOnce([file('one'), file('two')]);
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Waiting')).toBeTruthy());
  setup.resume();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(screen.getByText('two.pdf')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Process' }));
  await waitFor(() => expect(screen.getAllByText('Saved')).toHaveLength(2));
  expect(setup.saved.size).toBe(2);
});

it('retains the document ID when stopped during its first OCR page and resumes without a duplicate', async () => {
  const setup = fixture();
  const page = deferred<{ page: number; text: string; method: 'ocr' }>();
  setup.extract.mockImplementationOnce(() => page.promise);
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(setup.extract).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByRole('button', { name: 'Stop after this page' }));
  await act(async () => { page.resolve({ page: 1, text: 'Not checkpointed', method: 'ocr' }); });
  await waitFor(() => expect(screen.getByText('Stopped')).toBeTruthy());
  expect(setup.release).toHaveBeenCalledTimes(1);
  expect(setup.saved.size).toBe(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(setup.saved.size).toBe(1);
  expect([...setup.saved.values()][0].pages).toHaveLength(2);
});

it('preserves the previous batch when a new selection fails admission', async () => {
  const setup = fixture();
  await show(setup.tools);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  setup.picked.mockResolvedValueOnce(['a', 'b', 'c', 'd'].map(file));
  await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
  await waitFor(() => expect(screen.getByText('Check file count, size and page limits.')).toBeTruthy());
  expect(screen.getByText('one.pdf')).toBeTruthy();
  expect(screen.getByText('Saved')).toBeTruthy();
  expect(setup.saved.size).toBe(1);
});

function savedPartial(checksum = 'a'.repeat(64)): LocalDocument {
  return { id: 'restored-document', ownerId: 'owner-a', name: 'Earlier PDF', kind: 'pdf', version: 2, revision: 4,
    status: 'partial', pages: [{ page: 1, text: 'Previously saved page', method: 'edited' }], pageCount: 2,
    nextPage: 2, createdAt: 1, updatedAt: 2, sourceChecksum: checksum };
}

it('re-picks the source of a document from an earlier session and continues only its unsaved pages', async () => {
  const setup = fixture(); const document = savedPartial(); setup.saved.set(document.id, document);
  await render(<PaperProvider><DocumentImportPanel tools={setup.tools} scope={scope} onSettled={() => {}}
    resumeDocument={{ documentId: document.id, version: document.version, name: document.name, pagesDone: 1, pageCount: 2 }} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose original file' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(setup.saved.size).toBe(1);
  expect(setup.saved.get(document.id)?.pages).toEqual([
    { page: 1, text: 'Previously saved page', method: 'edited' }, { page: 2, text: 'Text 2', method: 'ocr' },
  ]);
  expect(setup.extract).toHaveBeenCalledTimes(1); expect(setup.release).toHaveBeenCalledTimes(1);
});

it('refuses a different re-picked file and keeps the existing document and saved-page count intact', async () => {
  const setup = fixture(); const document = savedPartial('b'.repeat(64)); setup.saved.set(document.id, document);
  await render(<PaperProvider><DocumentImportPanel tools={setup.tools} scope={scope} onSettled={() => {}}
    resumeDocument={{ documentId: document.id, version: document.version, name: document.name, pagesDone: 1, pageCount: 2 }} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose original file' }));
  await waitFor(() => expect(screen.getByText('Original file changed or missing. Choose it again.')).toBeTruthy());
  expect(screen.getByText(' · 1/2 pages')).toBeTruthy();
  expect(setup.saved.get(document.id)).toEqual(document); expect(setup.saved.size).toBe(1);
  expect(setup.extract).not.toHaveBeenCalled(); expect(setup.release).toHaveBeenCalledTimes(1);
});

it('requires exactly one original file when resuming a saved document', async () => {
  const setup = fixture(); const document = savedPartial(); setup.saved.set(document.id, document);
  setup.picked.mockResolvedValueOnce([file('one'), file('two')]);
  await render(<PaperProvider><DocumentImportPanel tools={setup.tools} scope={scope} onSettled={() => {}}
    resumeDocument={{ documentId: document.id, version: document.version, name: document.name, pagesDone: 1, pageCount: 2 }} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose original file' }));
  await waitFor(() => expect(screen.getByText('Choose only the original file.')).toBeTruthy());
  expect(setup.createSource).not.toHaveBeenCalled(); expect(setup.saved.size).toBe(1);
});

it('lets the user replace a staged file before starting extraction', async () => {
  const setup = fixture();
  const picker = React.createRef<{ open(): void; resume(): void }>();
  await render(<PaperProvider settings={{ icon: () => null }}><DocumentImportPanel tools={setup.tools}
    scope={scope} onSettled={() => {}} pickerRef={picker} /></PaperProvider>);
  await act(async () => picker.current!.open());
  expect(screen.getByText('one.pdf')).toBeTruthy();
  expect(setup.picked).toHaveBeenCalledWith(true);
  expect(screen.queryByRole('button', { name: 'Preview one.pdf' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remove one.pdf' })).toBeTruthy();
  expect(setup.createSource).not.toHaveBeenCalled();
  setup.picked.mockResolvedValueOnce([file('replacement')]);
  await fireEvent.press(screen.getByRole('button', { name: 'Replace' }));
  await screen.findByText('replacement.pdf');
  expect(screen.queryByText('one.pdf')).toBeNull();
  expect(setup.createSource).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and process' }));
  await waitFor(() => expect([...setup.saved.values()][0]?.status).toBe('ready'));
  expect(setup.createSource).toHaveBeenCalledWith(expect.objectContaining({ name: 'replacement.pdf' }));
});

describe('damaged and disguised files (week 6 fault matrix, native errors injected)', () => {
  it.each([
    ['PDF_INVALID', 'The PDF is damaged or incomplete. Export it again and retry.'],
    ['UNSUPPORTED_TYPE', 'This file type is not supported. Lens checks the real content, not only the file name. Use a PDF, DOCX, MD, TXT or image.'],
    ['PDF_LOCKED', 'The PDF is password protected. Remove the password first.'],
    ['EMPTY_FILE', 'The file is empty.'],
  ])('%s from inspect shows specific copy, extracts nothing and releases the source', async (code, copy) => {
    const setup = fixture();
    const { DocumentError } = jest.requireActual('../types/document.types');
    // A ".pdf" name with non-PDF bytes is reported by native byte sniffing as UNSUPPORTED_TYPE.
    setup.createSource.mockImplementationOnce(() => ({
      inspect: async () => { throw new DocumentError(code); },
      extractPage: setup.extract, release: setup.release,
    }));
    await show(setup.tools);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
    await waitFor(() => expect(screen.getByText(copy)).toBeTruthy());
    expect(setup.extract).not.toHaveBeenCalled();
    expect(setup.release).toHaveBeenCalledTimes(1);
    expect([...setup.saved.values()].filter((document) => document.pages.length)).toEqual([]);
  });

  it('keeps already saved pages when a later page is corrupt', async () => {
    const setup = fixture();
    const { DocumentError } = jest.requireActual('../types/document.types');
    setup.extract.mockImplementation(async (page: number) => {
      if (page === 2) throw new DocumentError('OCR_FAILED');
      return { page, text: `Text ${page}`, method: 'ocr' as const };
    });
    await show(setup.tools);
    await fireEvent.press(screen.getByRole('button', { name: 'Choose files' }));
    await waitFor(() => expect(screen.getByText('Text recognition failed on this page. Saved pages are kept.')).toBeTruthy());
    const [document] = setup.saved.values();
    expect(document.pages.map((page) => page.text)).toEqual(['Text 1']);
    expect(document.status).toBe('partial');
    expect(setup.release).toHaveBeenCalledTimes(1);
  });
});
