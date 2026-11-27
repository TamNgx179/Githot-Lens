import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentRagPanel } from '../components/DocumentRagPanel';
import type { RagIndexConsent } from '../services/rag-index-service';
import { ragUiFixture } from './rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));

function show(setup: ReturnType<typeof ragUiFixture>, onAsk = jest.fn(), pages = [2]) {
  const content = (selected: number[]) => <PaperProvider settings={{ icon: () => null }}>
    <DocumentRagPanel documents={setup.documents} tools={setup.tools} documentId={setup.document.id}
      version={1} name={setup.document.name} pages={selected} onAsk={onAsk} />
  </PaperProvider>;
  return { render: () => render(content(pages)), content, onAsk };
}
async function review() { await fireEvent.press(screen.getByRole('button', { name: 'Prepare pages' })); }
async function prepare() {
  await review(); await fireEvent.press(screen.getByRole('button', { name: 'Agree and index' }));
}

it('previews only checked pages before consent, then permits an explicit chat handoff', async () => {
  const setup = ragUiFixture(); const view = show(setup); await view.render();
  await review();
  expect(screen.getByText('Content page two')).toBeTruthy(); expect(screen.queryByText('Content page one')).toBeNull();
  expect(setup.submit).not.toHaveBeenCalled(); expect(setup.requestConsent).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and index' }));
  await waitFor(() => expect(screen.getByText('Ready to ask.')).toBeTruthy());
  expect(setup.submit.mock.calls[0][0].chunks.map((chunk) => chunk.page)).toEqual([2]);
  expect(view.onAsk).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Ask in chat' }));
  expect(view.onAsk).toHaveBeenCalledWith({ documentId: setup.document.id, version: 1, name: 'Lecture notes', pages: [2] });
});

it('hands the exact indexed page set to chat so it can be re-checked there', async () => {
  const setup = ragUiFixture(); const view = show(setup, jest.fn(), [2, 1]); await view.render(); await prepare();
  await waitFor(() => expect(screen.getByText('Ready to ask.')).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Ask in chat' }));
  const selection = view.onAsk.mock.calls[0][0];
  expect(selection.pages).toEqual([1, 2]);
  expect(await setup.tools.service.canAsk(selection.documentId, selection.version, selection.pages)).toBe(true);
  // A different page set must not pass the chat-side check against this index.
  expect(await setup.tools.service.canAsk(selection.documentId, selection.version, [1])).toBe(false);
});

it('keeps the document local when consent is declined', async () => {
  const setup = ragUiFixture(); setup.requestConsent.mockResolvedValueOnce(null);
  await show(setup).render(); await prepare();
  expect(setup.submit).not.toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Ask in chat' })).toBeDisabled();
});

it('rejects consent covering other pages without submitting any text', async () => {
  const setup = ragUiFixture();
  setup.requestConsent.mockResolvedValueOnce({ id: 'wrong', ownerId: 'owner-a', documentId: setup.document.id, version: 1, pages: [1, 2], expiresAt: Date.now() + 60_000 });
  await show(setup).render(); await prepare();
  expect(setup.submit).not.toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Ask in chat' })).toBeDisabled();
});

it('checks indexing status explicitly and never resubmits to poll', async () => {
  const setup = ragUiFixture(); setup.submit.mockResolvedValueOnce({ status: 'indexing' });
  await show(setup).render(); await prepare();
  expect(screen.getByRole('button', { name: 'Ask in chat' })).toBeDisabled();
  expect(setup.status).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask in chat' })).not.toBeDisabled());
  expect(setup.submit).toHaveBeenCalledTimes(1); expect(setup.status).toHaveBeenCalledTimes(1);
});

it('blocks asking if the index expires after its ready label was rendered', async () => {
  const setup = ragUiFixture(); const view = show(setup); await view.render(); await prepare();
  setup.expire(); await fireEvent.press(screen.getByRole('button', { name: 'Ask in chat' }));
  expect(view.onAsk).not.toHaveBeenCalled(); expect(screen.getByRole('button', { name: 'Ask in chat' })).toBeDisabled();
});

it('discards consent returned after a different page selection replaces the preview', async () => {
  const setup = ragUiFixture(); let resolve!: (consent: RagIndexConsent | null) => void;
  setup.requestConsent.mockReturnValueOnce(new Promise((accept) => { resolve = accept; }));
  const view = show(setup); const mounted = await view.render(); await prepare();
  await mounted.rerender(view.content([1]));
  await act(async () => { resolve({ id: 'old', ownerId: 'owner-a', documentId: setup.document.id, version: 1, pages: [2], expiresAt: Date.now() + 60_000 }); });
  expect(setup.submit).not.toHaveBeenCalled();
});

it('does not reuse the ready index of another page selection, and removes it before replacement', async () => {
  const setup = ragUiFixture(); const view = show(setup, jest.fn(), [1]); const mounted = await view.render(); await prepare();
  await mounted.rerender(view.content([2]));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask in chat' })).toBeDisabled());
  await prepare();
  expect(setup.remove).toHaveBeenCalledTimes(1); expect(setup.submit).toHaveBeenCalledTimes(2);
  expect(setup.submit.mock.calls[1][0].chunks.map((chunk) => chunk.page)).toEqual([2]);
});
