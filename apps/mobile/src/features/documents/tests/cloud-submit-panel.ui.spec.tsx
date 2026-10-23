import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentJobError, type DocumentJobSnapshot } from '../../document-jobs';
import { CloudSubmitPanel } from '../components/CloudSubmitPanel';
import type { DocumentService } from '../services/document-service';
import type { SelectedContent } from '../types/document.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));

const selected: SelectedContent = { documentId: 'doc-1', version: 3, pages: [{ page: 2, text: 'Exact page two text', method: 'ocr' }], text: 'Exact page two text' };
const receipt = { version: 1, mode: 'remote', jobId: 'job', clientRequestId: 'req', state: 'waiting_handler', stateVersion: 2, accepted: true,
  progress: null, deadline: '', expiresAt: '', error: null, retryAt: null } as DocumentJobSnapshot;

function show(submit = jest.fn(async (_content: SelectedContent) => receipt), pages = [2]) {
  const documents = { select: jest.fn(async () => selected) } as unknown as DocumentService;
  return { submit, documents, view: render(<PaperProvider settings={{ icon: () => null }}>
    <CloudSubmitPanel documents={documents} tools={{ submit }} documentId="doc-1" version={3} pages={pages} />
  </PaperProvider>) };
}
const review = () => fireEvent.press(screen.getByRole('button', { name: 'Review sending selected pages to cloud' }));

it('shows the exact text before sending and uploads nothing until the user agrees', async () => {
  const { submit, documents, view } = show(); await view;
  await review();
  expect(await screen.findByText('Exact page two text')).toBeTruthy();
  expect(documents.select).toHaveBeenCalledWith('doc-1', 3, [2]);
  expect(submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and send' }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith(selected));
  expect(await screen.findByText('Received by the server. It is waiting for a cloud processor (up to 24 hours).')).toBeTruthy();
});

it('cancels without sending', async () => {
  const { submit, view } = show(); await view;
  await review(); await screen.findByText('Exact page two text');
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('Exact page two text')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it('explains quota and keeps the reviewed text for a later retry', async () => {
  const submit = jest.fn(async (_content: SelectedContent): Promise<DocumentJobSnapshot> => { throw new DocumentJobError('JOB_QUOTA_EXCEEDED'); });
  const { view } = show(submit); await view;
  await review(); await screen.findByText('Exact page two text');
  await fireEvent.press(screen.getByRole('button', { name: 'Agree and send' }));
  expect(await screen.findByText('Cloud limit reached (5 jobs per day, 1 pending at a time). Local processing remains available.')).toBeTruthy();
  expect(screen.getByText('Exact page two text')).toBeTruthy();
});

it('is disabled until pages are checked', async () => {
  const { view } = show(undefined, []); await view;
  expect(screen.getByRole('button', { name: 'Review sending selected pages to cloud' })).toBeDisabled();
});
