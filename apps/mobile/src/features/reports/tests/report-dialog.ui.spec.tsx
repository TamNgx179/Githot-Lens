import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ReportAnswerDialog } from '../components/ReportAnswerDialog';
import { ChatScreen } from '../../chat/screens/ChatScreen';
import type { ChatService } from '../../chat/services/chat-service';
import { ReportError } from '../services/report-draft';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const answer = { turnId: 'turn-1', answer: 'Phòng thi là A1. Liên hệ 0901234567.', model: 'gpt-6.1-sol' };
const receipt = { receiptId: 'R-ABCDEFGH12', receivedAt: '2026-11-02T00:00:00.000Z', duplicate: false };
let ids = 0;
const createId = () => `00000000-0000-4000-8000-00000000000${++ids}`;
const show = (api: { submit: jest.Mock }) => render(<PaperProvider settings={{ icon: () => null }}>
  <ReportAnswerDialog answer={answer} api={api} createId={createId} onClose={jest.fn()} /></PaperProvider>);
beforeEach(() => { ids = 0; });

it('requires reason and consent; sends the edited excerpt only and shows the receipt', async () => {
  const api = { submit: jest.fn(async () => receipt) };
  await show(api);
  const send = () => screen.getByRole('button', { name: 'Send report' });
  expect(send()).toBeDisabled();
  await fireEvent.press(screen.getByText('Wrong or misleading'));
  expect(send()).toBeDisabled(); // consent still missing
  await fireEvent.changeText(screen.getByLabelText('Excerpt to send'), 'Phòng thi là A1.');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(send());
  await waitFor(() => expect(screen.getByText('R-ABCDEFGH12')).toBeTruthy());
  expect(api.submit).toHaveBeenCalledWith({ clientReportId: '00000000-0000-4000-8000-000000000001', kind: 'ai-answer', reason: 'incorrect',
    excerpt: 'Phòng thi là A1.', model: 'gpt-6.1-sol', consentVersion: 'report-v1' });
});

it('keeps the same report id across a retry after an offline failure', async () => {
  const api = { submit: jest.fn().mockRejectedValueOnce(new ReportError('OFFLINE')).mockResolvedValueOnce(receipt) };
  await show(api);
  await fireEvent.press(screen.getByText('Reveals personal data'));
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
  await waitFor(() => expect(screen.getByText('No connection. Nothing was sent; try again.')).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
  await waitFor(() => expect(screen.getByText('R-ABCDEFGH12')).toBeTruthy());
  expect(api.submit.mock.calls[0][0].clientReportId).toBe(api.submit.mock.calls[1][0].clientReportId);
});

it('chat offers Report answer from the long-press menu of finished answers only and hands over the turn', async () => {
  const conversation = { id: 'c1', ownerId: 'o', title: 'First', revision: 1, createdAt: 1, updatedAt: 1, turns: [
    { id: 't1', requestId: 'r1', prompt: 'Private question', answer: 'Done answer', status: 'complete', createdAt: 1, model: 'm' },
    { id: 't2', requestId: 'r2', prompt: 'Later', answer: 'Partial', status: 'streaming', createdAt: 2 },
  ] };
  const service = { list: jest.fn(async () => [{ ...conversation, turns: undefined, turnCount: 2, latestStatus: 'streaming' }]),
    read: jest.fn(async () => conversation), subscribe: jest.fn(() => () => {}), cancel: jest.fn() } as unknown as ChatService;
  const onReport = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={service} onReportAnswer={onReport} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'First' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'First' }));
  await waitFor(() => expect(screen.getByText('Done answer')).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Report answer' })).toBeNull();
  await act(async () => { fireEvent(screen.getByText('Partial'), 'longPress'); });
  expect(screen.queryByRole('menuitem', { name: 'Report answer' })).toBeNull();
  await act(async () => { fireEvent(screen.getByText('Done answer'), 'longPress'); });
  await act(async () => { fireEvent.press(screen.getByRole('menuitem', { name: 'Report answer' })); });
  expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', answer: 'Done answer' }));
});
