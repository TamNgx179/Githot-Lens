import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { DocumentRagPanel } from '../components/DocumentRagPanel';
import { ragUiFixture } from './rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

async function openAndEdit(text: string) {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture notes' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Edit page' }));
  await fireEvent.changeText(screen.getByLabelText('Page text'), text);
}

describe('Apply edit when index cleanup does not finish (review regression)', () => {
  it.each([
    ['throws', (setup: ReturnType<typeof ragUiFixture>) => jest.spyOn(setup.index, 'forget').mockRejectedValue(new Error('offline'))],
    ['returns cleanup_pending', (setup: ReturnType<typeof ragUiFixture>) => jest.spyOn(setup.index, 'forget').mockResolvedValue('cleanup_pending')],
  ])('saves the edit, closes the editor and explains cleanup when forget %s', async (_label, arrange) => {
    const setup = ragUiFixture();
    arrange(setup);
    await render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen service={setup.documents} ragTools={setup.tools} /></PaperProvider>);
    await openAndEdit('Corrected text');
    await fireEvent.press(screen.getByRole('button', { name: 'Apply edit' }));
    await waitFor(() => expect(screen.getByText(/old document index is not cleaned up yet/)).toBeTruthy());
    expect(screen.queryByText(/Failed\. Your input is kept/)).toBeNull();
    expect(screen.queryByText(/The document changed/)).toBeNull();
    const saved = await setup.documents.read(setup.document.id);
    expect(saved.version).toBe(2);
    expect(saved.pages[0].text).toBe('Corrected text');
    expect(screen.queryByRole('button', { name: 'Apply edit' })).toBeNull();
  });

  it('shows the plain success notice when cleanup succeeds', async () => {
    const setup = ragUiFixture();
    await render(<PaperProvider settings={{ icon: () => null }}><DocumentsScreen service={setup.documents} ragTools={setup.tools} /></PaperProvider>);
    await openAndEdit('Corrected text');
    await fireEvent.press(screen.getByRole('button', { name: 'Apply edit' }));
    await waitFor(() => expect(screen.getByText('Edit applied.')).toBeTruthy());
    expect(screen.queryByText(/not cleaned up yet/)).toBeNull();
  });
});

describe('index check error clears after a later successful check (review regression)', () => {
  const panel = (setup: ReturnType<typeof ragUiFixture>) => <PaperProvider settings={{ icon: () => null }}>
    <DocumentRagPanel documents={setup.documents} tools={setup.tools} documentId={setup.document.id}
      version={1} name={setup.document.name} pages={[2]} onAsk={jest.fn()} />
  </PaperProvider>;

  it('drops "Could not check the index." once the next load succeeds', async () => {
    const setup = ragUiFixture();
    const state = jest.spyOn(setup.index, 'state').mockRejectedValueOnce(new Error('flaky'));
    await render(panel(setup));
    await waitFor(() => expect(screen.getByText('Could not check the index.')).toBeTruthy());
    state.mockRestore();
    // Any index change notifies subscribers, which triggers a fresh load.
    await act(async () => { await setup.index.forget(setup.document.id); });
    await waitFor(() => expect(screen.queryByText('Could not check the index.')).toBeNull());
  });

  it('keeps an action error visible across the automatic reload it triggers', async () => {
    const setup = ragUiFixture();
    setup.submit.mockRejectedValueOnce(new Error('upload failed'));
    await render(panel(setup));
    await fireEvent.press(screen.getByRole('button', { name: 'Prepare pages' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Agree and index' }));
    await waitFor(() => expect(screen.getByText('Failed. Check version, connection and consent.')).toBeTruthy());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(screen.getByText('Failed. Check version, connection and consent.')).toBeTruthy();
  });
});
