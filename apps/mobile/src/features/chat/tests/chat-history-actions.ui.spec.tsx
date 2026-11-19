import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatScreen } from '../screens/ChatScreen';
import type { ChatService } from '../services/chat-service';
import type { Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ t: (en: string) => en }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function fixture() {
  const conversations: Conversation[] = ['First', 'Second'].map((title, index) => ({
    id: `conversation-${index}`, ownerId: 'owner-a', title, revision: 1, createdAt: 1, updatedAt: 1,
    turns: [{ id: `turn-${index}`, requestId: `request-${index}`, prompt: 'Question',
      answer: '<b>Plain text</b>\nTiếng Việt [[chunk-1]]', status: 'complete', createdAt: 1 }],
  }));
  const service = {
    list: jest.fn(async () => conversations.map(({ turns, ...item }) => ({ ...item, turnCount: turns.length, latestStatus: turns.at(-1)?.status ?? null }))),
    read: jest.fn(async (id: string) => conversations.find((item) => item.id === id)!),
    subscribe: jest.fn(() => () => {}), cancel: jest.fn(),
    delete: jest.fn(async (id: string) => { conversations.splice(conversations.findIndex((item) => item.id === id), 1); }),
  };
  return { service, value: service as unknown as ChatService, conversations };
}

const show = (service: ChatService, copyText?: (text: string) => Promise<void>) =>
  render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={service} copyText={copyText} /></PaperProvider>);

async function selectFirst() {
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'First' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'First' }));
  await waitFor(() => expect(screen.getByText('Question')).toBeTruthy());
}

let confirmation: AlertButton[];
beforeEach(() => {
  confirmation = [];
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { confirmation = buttons ?? []; });
});
afterEach(() => jest.restoreAllMocks());

it('copies exact plain text and waits for clipboard acknowledgement', async () => {
  const { value, conversations } = fixture();
  const pending = deferred();
  const copy = jest.fn(() => pending.promise);
  await show(value, copy); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
  expect(copy).toHaveBeenCalledWith(conversations[0].turns[0].answer);
  expect(screen.queryByText('Copied.')).toBeNull();
  await act(async () => { pending.resolve(); });
  await waitFor(() => expect(screen.getByText('Copied.')).toBeTruthy());
});

it('shows clipboard failure without a false success', async () => {
  await show(fixture().value, async () => { throw new Error('clipboard unavailable'); }); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(screen.getByText('Could not copy. Try again.')).toBeTruthy());
  expect(screen.queryByText('Copied.')).toBeNull();
});

it('hides copying when no platform adapter is supplied', async () => {
  await show(fixture().value); await selectFirst();
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
});

it('deletes only after confirmation and keeps the unsubmitted composer', async () => {
  const { value, service } = fixture();
  await show(value); await selectFirst();
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Keep this draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  expect(service.delete).not.toHaveBeenCalled();
  expect(confirmation.find((button) => button.style === 'cancel')).toBeDefined();
  await act(async () => { confirmation.find((button) => button.style === 'destructive')?.onPress?.(); });
  await waitFor(() => expect(screen.getByText('Conversation deleted.')).toBeTruthy());
  expect(service.delete).toHaveBeenCalledWith('conversation-0');
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  expect(screen.queryByRole('button', { name: 'First' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  expect(screen.getByDisplayValue('Keep this draft')).toBeTruthy();
});

it('ignores a confirmation after switching away and back to the same conversation', async () => {
  const { value, service } = fixture();
  await show(value); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  const oldConfirm = confirmation.find((button) => button.style === 'destructive')!;
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Second' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'First' }));
  await act(async () => { oldConfirm.onPress?.(); });
  expect(service.delete).not.toHaveBeenCalled();
});

it('keeps history visible when deletion fails', async () => {
  const { value, service } = fixture();
  service.delete.mockRejectedValueOnce(new Error('disk unavailable'));
  await show(value); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  await act(async () => { confirmation.find((button) => button.style === 'destructive')?.onPress?.(); });
  await waitFor(() => expect(screen.getByText(/Not completed/)).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  expect(screen.getByRole('button', { name: 'First' })).toBeTruthy();
  expect(screen.queryByText('Conversation deleted.')).toBeNull();
});

it('does not repeat a deletion while its storage write is pending', async () => {
  const { value, service } = fixture();
  const pending = deferred();
  service.delete.mockImplementationOnce(() => pending.promise);
  await show(value); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  const confirm = confirmation.find((button) => button.style === 'destructive')!;
  await act(async () => { confirm.onPress?.(); confirm.onPress?.(); });
  expect(service.delete).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Conversation deleted.')).toBeNull();
  await act(async () => { pending.resolve(); });
});

it('clears the previous copy success before reporting a subsequent failure', async () => {
  const copy = jest.fn<Promise<void>, [string]>().mockResolvedValueOnce().mockRejectedValueOnce(new Error('clipboard unavailable'));
  await show(fixture().value, copy); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(screen.getByText('Copied.')).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(screen.getByText('Could not copy. Try again.')).toBeTruthy());
  expect(screen.queryByText('Copied.')).toBeNull();
});

it('ignores a pending confirmation after unmount', async () => {
  const { value, service } = fixture();
  const view = await show(value); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  await view.unmount();
  await act(async () => { confirmation.find((button) => button.style === 'destructive')?.onPress?.(); });
  expect(service.delete).not.toHaveBeenCalled();
});

it('ignores a confirmation across a service change even when the original service returns', async () => {
  const first = fixture();
  const second = fixture();
  const view = await show(first.value); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Conversation options' })[0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete conversation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close history' }));
  const confirm = confirmation.find((button) => button.style === 'destructive')!;
  await view.rerender(<PaperProvider><ChatScreen service={second.value} /></PaperProvider>);
  await view.rerender(<PaperProvider><ChatScreen service={first.value} /></PaperProvider>);
  await act(async () => { confirm.onPress?.(); });
  expect(first.service.delete).not.toHaveBeenCalled();
  expect(second.service.delete).not.toHaveBeenCalled();
});

it('discards a late clipboard result from a previous service lifecycle', async () => {
  const first = fixture();
  const second = fixture();
  const pending = deferred();
  const copy = jest.fn(() => pending.promise);
  const view = await show(first.value, copy); await selectFirst();
  await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
  await view.rerender(<PaperProvider><ChatScreen service={second.value} copyText={copy} /></PaperProvider>);
  await view.rerender(<PaperProvider><ChatScreen service={first.value} copyText={copy} /></PaperProvider>);
  await act(async () => { pending.resolve(); });
  expect(screen.queryByText('Copied.')).toBeNull();
});
