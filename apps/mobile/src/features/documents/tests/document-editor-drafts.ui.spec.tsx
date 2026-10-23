import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { DocumentError } from '../types/document.types';
import { ragUiFixture } from './rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const show = (setup: ReturnType<typeof ragUiFixture>) => render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen service={setup.documents} /></PaperProvider>);
async function open() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture notes' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Lecture notes' }));
}
async function edit(text: string) {
  await fireEvent.press(screen.getByRole('button', { name: 'Correct page text' }));
  await fireEvent.changeText(screen.getByLabelText('Page text'), text);
}

it('saves, remounts, restores and explicitly applies a correction without changing canonical content early', async () => {
  const setup = ragUiFixture(); const view = await show(setup); await open(); await edit('My restored correction');
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction draft' }));
  await waitFor(() => expect(screen.getByText('Correction draft saved locally · page unchanged.')).toBeTruthy());
  expect((await setup.documents.select(setup.document.id, 1, [1])).text).toBe('Content page one');
  expect(setup.submit).not.toHaveBeenCalled();
  await view.unmount(); await show(setup); await open();
  await fireEvent.press(screen.getByRole('button', { name: 'Resume saved edit on page 1' }));
  expect(screen.getByDisplayValue('My restored correction')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction' }));
  await waitFor(() => expect(screen.getByText('Correction applied. The saved draft for this page was removed.')).toBeTruthy());
  const applied = await setup.documents.read(setup.document.id);
  expect(applied.version).toBe(2); expect(applied.pages[0].text).toBe('My restored correction');
  expect(applied.editorDrafts).toBeUndefined();
});

it('keeps typed input and never shows save success if saving the correction draft fails', async () => {
  const setup = ragUiFixture(); await show(setup); await open(); await edit('Keep this edit');
  jest.spyOn(setup.documents, 'saveEditorDraft').mockRejectedValueOnce(new DocumentError('DOCUMENT_SAVE_FAILED'));
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction draft' }));
  await waitFor(() => expect(screen.getByText(/The operation failed/)).toBeTruthy());
  expect(screen.getByDisplayValue('Keep this edit')).toBeTruthy();
  expect(screen.queryByText('Correction draft saved locally · page unchanged.')).toBeNull();
  expect((await setup.documents.read(setup.document.id)).editorDrafts).toBeUndefined();
});

it('requires review of the latest canonical page before applying a restored stale draft', async () => {
  const setup = ragUiFixture();
  await setup.documents.saveEditorDraft(setup.document.id, 1, 1, 'My old correction');
  await setup.documents.editPage(setup.document.id, 1, 1, 'New canonical text');
  await show(setup); await open();
  await fireEvent.press(screen.getByRole('button', { name: 'Resume saved edit on page 1' }));
  expect(screen.getByDisplayValue('My old correction')).toBeTruthy();
  expect(screen.getByText('New canonical text')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save correction' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Use my edit with the latest version' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction' }));
  await waitFor(() => expect(screen.getByText('Correction applied. The saved draft for this page was removed.')).toBeTruthy());
  expect((await setup.documents.read(setup.document.id)).pages[0].text).toBe('My old correction');
});

it('shows field errors for oversized edits and allows an empty saved correction draft', async () => {
  const setup = ragUiFixture(); await show(setup); await open(); await edit('x'.repeat(50_001));
  expect(screen.getByText('Use at most 50,000 characters and remove binary characters.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save correction draft' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Page text'), '');
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction draft' }));
  await waitFor(() => expect(screen.getByText('Correction draft saved locally · page unchanged.')).toBeTruthy());
  expect((await setup.documents.read(setup.document.id)).editorDrafts?.[0].text).toBe('');
});

it('deletes a saved correction draft without changing the page text or document version', async () => {
  const setup = ragUiFixture(); await setup.documents.saveEditorDraft(setup.document.id, 1, 1, 'Discard draft');
  await show(setup); await open();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete saved correction draft' }));
  await waitFor(() => expect(screen.getByText('Saved correction draft removed. Page content is unchanged.')).toBeTruthy());
  const document = await setup.documents.read(setup.document.id);
  expect(document.version).toBe(1); expect(document.pages[0].text).toBe('Content page one');
  expect(document.editorDrafts).toBeUndefined();
});

it('retains local edits after a conflicting newer draft save and restores the newer draft only on request', async () => {
  const setup = ragUiFixture();
  await setup.documents.saveEditorDraft(setup.document.id, 1, 1, 'Initial draft');
  await show(setup); await open();
  await fireEvent.press(screen.getByRole('button', { name: 'Resume saved edit on page 1' }));
  await fireEvent.changeText(screen.getByLabelText('Page text'), 'My in-memory edit');
  await setup.documents.saveEditorDraft(setup.document.id, 1, 1, 'Newer persisted draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction draft' }));
  await waitFor(() => expect(screen.getByText(/The operation failed/)).toBeTruthy());
  expect(screen.getByDisplayValue('My in-memory edit')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save correction' })).toBeDisabled();
  expect((await setup.documents.read(setup.document.id)).editorDrafts?.[0].text).toBe('Newer persisted draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Restore saved correction draft' }));
  expect(screen.getByDisplayValue('Newer persisted draft')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Save correction' }));
  await waitFor(() => expect(screen.getByText('Correction applied. The saved draft for this page was removed.')).toBeTruthy());
  expect((await setup.documents.read(setup.document.id)).pages[0].text).toBe('Newer persisted draft');
});
