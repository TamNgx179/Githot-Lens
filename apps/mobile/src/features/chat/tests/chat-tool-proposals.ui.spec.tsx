import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { CalendarContractError } from '../../calendar';
import { ChatScreen } from '../screens/ChatScreen';
import type { ChatService } from '../services/chat-service';
import type { ChatToolProposal, Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const proposal: ChatToolProposal = { callId: 'call-1', name: 'propose_calendar_draft', arguments: { title: 'Họp', date: '2026-10-26', start: '09:00' } };

function service(): ChatService {
  const conversation: Conversation = { id: 'conversation-1', ownerId: 'owner-a', title: 'Plan', revision: 1, createdAt: 1, updatedAt: 1,
    turns: [{ id: 'turn-1', requestId: 'request-1', prompt: 'Đặt lịch họp', answer: 'Mình đề xuất lịch.', status: 'complete', createdAt: 1, toolProposals: [proposal] }] };
  return {
    list: jest.fn(async () => [{ id: conversation.id, ownerId: 'owner-a', title: 'Plan', revision: 1, createdAt: 1, updatedAt: 1, turnCount: 1, latestStatus: 'complete' }]),
    read: jest.fn(async () => conversation), subscribe: jest.fn(() => () => {}), cancel: jest.fn(),
  } as unknown as ChatService;
}

async function open(onReview?: (proposal: ChatToolProposal) => Promise<void>) {
  await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={service()} onReviewToolProposal={onReview} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Plan' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Plan' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review calendar draft' })).toBeTruthy());
}

it('hands a copy of the proposal to the calendar reviewer', async () => {
  const review = jest.fn(async (_proposal: ChatToolProposal) => undefined);
  await open(review);
  await fireEvent.press(screen.getByRole('button', { name: 'Review calendar draft' }));
  await waitFor(() => expect(review).toHaveBeenCalledWith(proposal));
  expect(review.mock.calls[0][0]).not.toBe(proposal);
  expect(screen.queryByText(/missing a valid title/)).toBeNull();
});

it('explains an invalid draft instead of failing silently', async () => {
  await open(async () => { throw new CalendarContractError('CALENDAR_DRAFT_INVALID'); });
  await fireEvent.press(screen.getByRole('button', { name: 'Review calendar draft' }));
  expect(await screen.findByText('The event is missing a title, date or time.')).toBeTruthy();
});

it('explains when review is unavailable and disables the action without a reviewer', async () => {
  await open(async () => { throw new CalendarContractError('CALENDAR_REVIEW_UNAVAILABLE'); });
  await fireEvent.press(screen.getByRole('button', { name: 'Review calendar draft' }));
  expect(await screen.findByText('This suggestion is not supported.')).toBeTruthy();
});

it('disables the action when no reviewer is wired', async () => {
  await open();
  expect(screen.getByRole('button', { name: 'Review calendar draft' })).toBeDisabled();
});
