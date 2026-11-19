import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatScreen } from '../screens/ChatScreen';
import type { ChatService } from '../services/chat-service';
import type { ChatTurn, Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

function service(turns: ChatTurn[]): ChatService {
  const conversation = { id: 'conversation-1', ownerId: 'owner-a', title: 'Errors', revision: 1, createdAt: 1, updatedAt: 1, turns } as Conversation;
  return {
    list: jest.fn(async () => [{ id: conversation.id, ownerId: 'owner-a', title: 'Errors', revision: 1, createdAt: 1, updatedAt: 1, turnCount: turns.length, latestStatus: turns[turns.length - 1].status }]),
    read: jest.fn(async () => conversation), subscribe: jest.fn(() => () => {}), cancel: jest.fn(),
  } as unknown as ChatService;
}

async function open(turns: ChatTurn[]) {
  await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={service(turns)} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Errors' }));
}

it('explains quota, rate-limit and dropped-stream turns instead of a bare status', async () => {
  await open([
    { id: 't1', requestId: 'r1', prompt: 'Q1', answer: '', status: 'failed', errorCode: 'CHAT_DAILY_LIMIT', createdAt: 1 },
    { id: 't2', requestId: 'r2', prompt: 'Q2', answer: '', status: 'failed', errorCode: 'CHAT_RATE_LIMITED', createdAt: 2 },
    { id: 't3', requestId: 'r3', prompt: 'Q3', answer: 'Partial answer', status: 'interrupted', errorCode: 'STREAM_IDLE_TIMEOUT', createdAt: 3 },
  ]);
  await waitFor(() => expect(screen.getByText('Today’s AI limit is used up. Your question is saved; try again tomorrow.')).toBeTruthy());
  expect(screen.getByText('Too many requests right now. Wait a minute, then send again.')).toBeTruthy();
  expect(screen.getByText(/connection dropped before the answer finished/)).toBeTruthy();
  expect(screen.getByText(/Partial answer/)).toBeTruthy();
  expect(screen.queryByText(/CHAT_DAILY_LIMIT|STREAM_IDLE_TIMEOUT/)).toBeNull();
});

it('adds nothing for unknown codes or completed turns', async () => {
  await open([
    { id: 't1', requestId: 'r1', prompt: 'Q1', answer: '', status: 'failed', errorCode: 'BRAND_NEW_CODE', createdAt: 1 },
    { id: 't2', requestId: 'r2', prompt: 'Q2', answer: 'Done answer', status: 'complete', errorCode: 'CHAT_RATE_LIMITED', createdAt: 2 },
  ]);
  await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy());
  expect(screen.queryByText(/Wait a minute/)).toBeNull();
  expect(screen.queryByText(/BRAND_NEW_CODE/)).toBeNull();
});

describe('Ask again', () => {
  const failed: ChatTurn = { id: 't1', requestId: 'r1', prompt: 'Tổng tiền LENS123?', answer: '', status: 'failed', errorCode: 'CHAT_RATE_LIMITED', createdAt: 1 };

  it('copies the failed question into the composer without sending it', async () => {
    const chat = service([failed]);
    await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={chat} /></PaperProvider>);
    await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Errors' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Ask again' }));
    expect(screen.getByDisplayValue('Tổng tiền LENS123?')).toBeTruthy();
    expect(screen.getByText('Question copied below. Review it, then send.')).toBeTruthy();
    expect((chat as unknown as { queue?: jest.Mock }).queue).toBeUndefined();
    expect((chat as unknown as { send?: jest.Mock }).send).toBeUndefined();
  });

  it('keeps a different question the user is writing', async () => {
    await open([failed]);
    await fireEvent.changeText(await screen.findByPlaceholderText('Message Lens'), 'My new question');
    await fireEvent.press(screen.getByRole('button', { name: 'Ask again' }));
    expect(screen.getByDisplayValue('My new question')).toBeTruthy();
    expect(screen.getByText('Send or clear the question you are writing first.')).toBeTruthy();
  });

  it('is not offered for completed turns', async () => {
    await open([{ ...failed, status: 'complete', answer: 'Full answer', errorCode: undefined }]);
    await waitFor(() => expect(screen.getByText(/Full answer/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull();
  });
});
