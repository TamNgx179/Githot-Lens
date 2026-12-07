import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatScreen, type ChatScreenProps } from '../screens/ChatScreen';
import { ChatService } from '../services/chat-service';
import { CHAT_LIMITS, ChatRequestGate } from '../services/chat-policy';
import { CALENDAR_INSTRUCTIONS } from '../services/composer-prompt';
import { cloneConversation, type ChatStore, type Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const [header] = CALENDAR_INSTRUCTIONS;
const calendarLimit = CHAT_LIMITS.promptChars - header.length - 1;
const group = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function fixture() {
  const records = new Map<string, Conversation>();
  const store: ChatStore = {
    list: async (owner) => [...records.values()].filter((item) => item.ownerId === owner).map(({ turns, ...item }) => ({ ...item, turnCount: turns.length, latestStatus: turns.at(-1)?.status ?? null })),
    get: async (owner, id) => records.get(id)?.ownerId === owner ? cloneConversation(records.get(id)!) : null,
    insert: async (item) => { records.set(item.id, cloneConversation(item)); },
    replace: async (item, revision) => {
      if (records.get(item.id)?.revision !== revision) return false;
      records.set(item.id, cloneConversation(item)); return true;
    },
    delete: async (_owner, id) => { records.delete(id); }, deleteAll: async () => { records.clear(); },
  };
  let id = 0;
  const transport = { stream: jest.fn(async function* () { yield { type: 'complete' as const }; }) };
  const service = new ChatService({ store, transport, session: { ownerId: 'owner-a', isCurrent: () => true }, gate: new ChatRequestGate(), createId: () => `chat-${++id}`, now: () => Date.now() });
  return { service, records, transport };
}

const show = (props: ChatScreenProps) => render(<PaperProvider settings={{ icon: () => null }}><ChatScreen {...props} /></PaperProvider>);
const storedTurns = (records: Map<string, Conversation>) => [...records.values()].flatMap((conversation) => conversation.turns);

it('consumes Android Back to close the tools menu without losing the unsent question', async () => {
  const handlers = new Set<() => boolean | null | undefined>();
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const invoke = () => handler({ type: 'hardwareBackPress', timeStamp: Date.now() });
    handlers.add(invoke);
    return { remove: () => { handlers.delete(invoke); } };
  });
  try {
    const setup = fixture();
    await show({ service: setup.service });
    await fireEvent.changeText(screen.getByLabelText('Question'), '/lich Họp nhóm 9 giờ');
    await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
    let consumed = false;
    await act(async () => { consumed = [...handlers].reverse().some(handler => handler() === true); });
    expect(consumed).toBe(true);
    expect(screen.queryByRole('button', { name: 'Create calendar event' })).toBeNull();
    expect(screen.getByLabelText('Question')).toHaveDisplayValue('/lich Họp nhóm 9 giờ');
    expect(screen.getByText('Create event')).toBeTruthy();
    expect(setup.transport.stream).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});

it('does not consume Back from a hidden Chat tab and removes menu listeners on close and unmount', async () => {
  const handlers = new Set<() => boolean | null | undefined>();
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const invoke = () => handler({ type: 'hardwareBackPress', timeStamp: Date.now() });
    handlers.add(invoke);
    return { remove: () => { handlers.delete(invoke); } };
  });
  let focused = false;
  try {
    const setup = fixture();
    const view = await show({ service: setup.service, isFocused: () => focused });
    expect(handlers.size).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
    expect(handlers.size).toBe(1);
    let consumed = true;
    await act(async () => { consumed = [...handlers].some(handler => handler() === true); });
    expect(consumed).toBe(false);
    expect(screen.getByRole('button', { name: 'Create calendar event' })).toBeTruthy();
    focused = true;
    await act(async () => { consumed = [...handlers].some(handler => handler() === true); });
    expect(consumed).toBe(true);
    expect(handlers.size).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
    expect(handlers.size).toBe(1);
    await view.unmount();
    expect(handlers.size).toBe(0);
  } finally { spy.mockRestore(); }
});

it('removes an open tools menu and its Back listener when the chat service changes', async () => {
  const handlers = new Set<() => boolean | null | undefined>();
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    const invoke = () => handler({ type: 'hardwareBackPress', timeStamp: Date.now() });
    handlers.add(invoke);
    return { remove: () => { handlers.delete(invoke); } };
  });
  try {
    const first = fixture();
    const second = fixture();
    const view = await show({ service: first.service });
    await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
    expect(handlers.size).toBe(1);
    await view.rerender(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={second.service} /></PaperProvider>);
    expect(screen.queryByRole('button', { name: 'Create calendar event' })).toBeNull();
    expect(handlers.size).toBe(0);
    expect(first.transport.stream).not.toHaveBeenCalled();
    expect(second.transport.stream).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});

it('turns on calendar mode from the tools menu and stores the instruction with the question', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Create calendar event' }));
  expect(screen.getByText('Create event')).toBeTruthy();
  expect(screen.getByPlaceholderText('Enter event details')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Họp nhóm thứ hai 9h');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(storedTurns(setup.records)).toHaveLength(1));
  expect(storedTurns(setup.records)[0].prompt).toBe(`${header}\nHọp nhóm thứ hai 9h`);
  // The transcript shows only what the user typed and the title skips the instruction.
  await waitFor(() => expect(screen.getByText('Họp nhóm thứ hai 9h')).toBeTruthy());
  expect(screen.queryByText(new RegExp(header.slice(0, 30)))).toBeNull();
  expect([...setup.records.values()][0].title).toBe('Họp nhóm thứ hai 9h');
});

it('accepts the /lich command and leaves calendar mode with the close button', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.changeText(screen.getByLabelText('Question'), '/lich ăn trưa với khách');
  expect(screen.getByText('Create event')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Exit calendar mode' }));
  expect(screen.queryByText('Create event')).toBeNull();
  expect(screen.getByDisplayValue('ăn trưa với khách')).toBeTruthy();
});

it('does not send a bare /lich command', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.changeText(screen.getByLabelText('Question'), '/lich ');
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  expect(setup.records.size).toBe(0);
});

it('counts the calendar instruction in the limit, so the counter matches what can be sent', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Create calendar event' }));
  await fireEvent.changeText(screen.getByLabelText('Question'), 'a'.repeat(calendarLimit));
  expect(screen.getByText(`${group(calendarLimit)}/${group(calendarLimit)}`)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(storedTurns(setup.records)).toHaveLength(1));
  expect(storedTurns(setup.records)[0].prompt).toHaveLength(CHAT_LIMITS.promptChars);
});

it('explains the smaller calendar limit when the question is one character too long', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.press(screen.getByRole('button', { name: 'Chat tools' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Create calendar event' }));
  await fireEvent.changeText(screen.getByLabelText('Question'), 'a'.repeat(calendarLimit + 1));
  expect(screen.getByText(`${group(calendarLimit + 1)}/${group(calendarLimit)}`)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(screen.getByText(`Enter 1–${group(calendarLimit)} characters.`)).toBeTruthy());
  expect(setup.records.size).toBe(0);
});

it('keeps the full 12,000-character budget for ordinary questions', async () => {
  const setup = fixture();
  await show({ service: setup.service });
  await fireEvent.changeText(screen.getByLabelText('Question'), 'b'.repeat(11_500));
  expect(screen.getByText('11,500/12,000')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Question'), 'b'.repeat(10_999));
  expect(screen.queryByText(/\/12,000/)).toBeNull();
});

it('asks for consent once per send and sends plain questions as direct text', async () => {
  const setup = fixture();
  type ConsentArgs = Parameters<NonNullable<ChatScreenProps['requestConsent']>>;
  const requestConsent = jest.fn(async (conversationId: ConsentArgs[0], turn: ConsentArgs[1], _options?: ConsentArgs[2]) => ({
    id: 'consent-1', ownerId: 'owner-a', conversationId, requestId: turn.requestId, prompt: turn.prompt, expiresAt: Date.now() + 60_000,
  }));
  await show({ service: setup.service, requestConsent });
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Plain question');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(storedTurns(setup.records)[0]?.status).toBe('complete'));
  expect(requestConsent).toHaveBeenCalledTimes(1);
  expect(requestConsent.mock.calls[0][2]).toEqual({ directTextSend: true });
  expect(setup.transport.stream).toHaveBeenCalledTimes(1);
});

it('does not mark calendar questions as direct text sends', async () => {
  const setup = fixture();
  const requestConsent = jest.fn(async () => null);
  await show({ service: setup.service, requestConsent });
  await fireEvent.changeText(screen.getByLabelText('Question'), '/lich họp 3h chiều');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(requestConsent).toHaveBeenCalledTimes(1));
  expect(requestConsent.mock.calls[0]).toHaveLength(2);
  // Declined consent leaves the question queued locally, never sent.
  await waitFor(() => expect(storedTurns(setup.records)[0]?.status).toBe('queued'));
  expect(setup.transport.stream).not.toHaveBeenCalled();
});
