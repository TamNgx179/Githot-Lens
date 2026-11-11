import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { ragUiFixture } from './rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

async function show(setup: ReturnType<typeof ragUiFixture>) {
  const view = await render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen service={setup.documents} ragTools={setup.tools} /></PaperProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture notes' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Use pages' }));
  return view;
}

it('restores saved pages after remount without requesting consent or sending content', async () => {
  const setup = ragUiFixture(); const view = await show(setup);
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select page 2' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save selection' }));
  await waitFor(() => expect(screen.getByText('Selection saved.')).toBeTruthy());
  expect((await setup.documents.read(setup.document.id)).savedPageSelection?.pages).toEqual([2]);
  await view.unmount(); await show(setup);
  expect(screen.getByRole('button', { name: 'Save selection' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select page 2' }));
  expect(screen.getByText('Selection not saved.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Save selection' }));
  await waitFor(() => expect(screen.getByText('No pages selected.')).toBeTruthy());
  expect((await setup.documents.read(setup.document.id)).savedPageSelection).toBeUndefined();
  expect(setup.requestConsent).not.toHaveBeenCalled();
  expect(setup.submit).not.toHaveBeenCalled();
});

it('keeps unsaved choices visible when persistence fails', async () => {
  const setup = ragUiFixture(); await show(setup);
  jest.spyOn(setup.documents, 'savePageSelection').mockRejectedValueOnce(new Error('disk full'));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select page 1' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save selection' }));
  await waitFor(() => expect(screen.getByText(/Failed. Your input is kept/)).toBeTruthy());
  expect(screen.getByText('Selection not saved.')).toBeTruthy();
  expect((await setup.documents.read(setup.document.id)).savedPageSelection).toBeUndefined();
});
