import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { ragUiFixture } from './rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

async function open(setup: ReturnType<typeof ragUiFixture>) {
  await render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen service={setup.documents} ragTools={setup.tools} /></PaperProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture notes' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Document options' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Delete document' }));
}

it('keeps the document until confirmed and supports cancelling deletion', async () => {
  const setup = ragUiFixture(); await open(setup);
  expect(await setup.documents.read(setup.document.id)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Keep' }));
  expect(screen.queryByRole('button', { name: 'Confirm delete' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete document' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm delete' }));
  await waitFor(() => expect(screen.getByText('Document deleted.')).toBeTruthy());
  expect(await setup.documents.list()).toEqual([]);
});

it('retains local content when index cleanup fails and retries cleanup on confirmation', async () => {
  const setup = ragUiFixture();
  const content = await setup.documents.select(setup.document.id, 1, [1]);
  const consent = await setup.requestConsent(content);
  await setup.index.index(consent!);
  setup.remove.mockRejectedValueOnce(new Error('offline'));
  await open(setup);
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm delete' }));
  await waitFor(() => expect(screen.getByText(/Index cleanup pending/)).toBeTruthy());
  expect(await setup.documents.read(setup.document.id)).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm delete' })).not.toBeDisabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm delete' }));
  await waitFor(() => expect(screen.getByText('Document deleted.')).toBeTruthy());
  expect(setup.remove).toHaveBeenCalledTimes(2);
  expect(await setup.documents.list()).toEqual([]);
});
