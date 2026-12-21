import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatScreen, type ChatScreenProps } from '../screens/ChatScreen';
import type { ChatService } from '../services/chat-service';
import type { ChatTurn, Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

function service(turns: ChatTurn[]) {
  const conversation = { id: 'c1', ownerId: 'o', title: 'First', revision: 1, createdAt: 1, updatedAt: 1, turns } as Conversation;
  const queued: ChatTurn = { id: 'new', requestId: 'r-new', prompt: 'Next question', answer: '', status: 'queued', createdAt: 9 };
  return {
    list: jest.fn(async () => [{ id: 'c1', ownerId: 'o', title: 'First', revision: 1, createdAt: 1, updatedAt: 1, turnCount: turns.length, latestStatus: turns.at(-1)?.status ?? null }]),
    read: jest.fn(async () => conversation), subscribe: jest.fn(() => () => {}), cancel: jest.fn(),
    queue: jest.fn(async () => queued), send: jest.fn(), create: jest.fn(async () => conversation),
  } as unknown as ChatService & { cancel: jest.Mock; queue: jest.Mock };
}

async function open(chat: ChatService, props: Partial<ChatScreenProps> = {}) {
  await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={chat} {...props} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'First' }));
}

const done = (answer: string, extra: Partial<ChatTurn> = {}): ChatTurn => ({ id: 't1', requestId: 'r1', prompt: 'Question', answer, status: 'complete', createdAt: 1, ...extra });

it('turns the send button into the only stop control while an answer streams', async () => {
  const chat = service([{ ...done('Partial'), status: 'streaming' }]);
  await open(chat);
  const stop = await screen.findByRole('button', { name: 'Stop answering' });
  expect(stop).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
  await fireEvent.press(stop);
  expect(chat.cancel).toHaveBeenCalledTimes(1);
});

it('shows stop as soon as sending starts, before any token arrives', async () => {
  const chat = service([done('Earlier answer')]);
  const consent = jest.fn(() => new Promise<null>(() => {}));
  await open(chat, { requestConsent: consent });
  await fireEvent.changeText(await screen.findByLabelText('Question'), 'Next question');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(consent).toHaveBeenCalled());
  const stop = screen.getByRole('button', { name: 'Stop answering' });
  expect(stop).toBeEnabled();
  await fireEvent.press(stop);
  expect(chat.cancel).toHaveBeenCalled();
});

it('keeps Report answer off the transcript and offers it from the answer’s long-press menu', async () => {
  const onReport = jest.fn();
  await open(service([done('Done answer')]), { onReportAnswer: onReport });
  await waitFor(() => expect(screen.getByText('Done answer')).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Report answer' })).toBeNull();
  await act(async () => { fireEvent(screen.getByText('Done answer'), 'longPress'); });
  await act(async () => { fireEvent.press(screen.getByRole('menuitem', { name: 'Report answer' })); });
  expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', answer: 'Done answer' }));
  expect(screen.queryByRole('menuitem', { name: 'Report answer' })).toBeNull();
});

it('renders bold Markdown without leaking asterisks', async () => {
  await open(service([done('Bạn muốn chuẩn bị bản nháp cho **lịch trên thiết bị**.\n- Tên sự kiện')]));
  await waitFor(() => expect(screen.getByText('lịch trên thiết bị')).toBeTruthy());
  expect(screen.queryByText(/\*\*/)).toBeNull();
  expect(screen.getByText(/• Tên sự kiện/)).toBeTruthy();
});

it('shows only the document name on the question and opens cited pages by name and page', async () => {
  const onOpen = jest.fn();
  await open(service([done('See [[v1:p2:c1]]', { rag: { documentId: 'd1', version: 1, name: 'Lecture notes.pdf' } as ChatTurn['rag'],
    sourceStatus: 'ok', citations: [{ chunkId: 'v1:p2:c1', page: 2 }] })]), { onOpenCitation: onOpen });
  await waitFor(() => expect(screen.getByText('Lecture notes.pdf')).toBeTruthy());
  expect(screen.queryByText(/Document version/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Open Lecture notes.pdf, page 2' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'd1', version: 1, name: 'Lecture notes.pdf' }), { chunkId: 'v1:p2:c1', page: 2 });
});

describe('attached document that is not ready yet', () => {
  const selection = { documentId: 'd1', version: 1, name: 'Notes.pdf', pages: [2, 3] };

  async function attach(prepare: (rag: unknown) => Promise<boolean>, extra: Partial<ChatScreenProps> = {}) {
    const chat = service([done('Earlier')]);
    const setup = jest.fn(() => null);
    const consent = jest.fn(() => new Promise<null>(() => {}));
    // A fresh composer: the document is attached before the conversation exists.
    await render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={chat} ragSelection={selection}
      canAskDocument={async () => false} onPrepareDocument={jest.fn(prepare)} renderAttachmentSetup={setup} requestConsent={consent} {...extra} /></PaperProvider>);
    await waitFor(() => expect(screen.getByText('Notes.pdf')).toBeTruthy());
    await fireEvent.changeText(await screen.findByLabelText('Question'), 'What is on page 2?');
    return { chat, setup, consent };
  }

  it('prepares through the host, shows only a chip spinner, then queues with name and pages kept', async () => {
    let finish: (ready: boolean) => void = () => {};
    const { chat, setup } = await attach(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(screen.getByLabelText('Preparing Notes.pdf')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Stop answering' })).toBeEnabled();
    expect(chat.queue).not.toHaveBeenCalled();
    await act(async () => { finish(true); });
    await waitFor(() => expect(chat.queue).toHaveBeenCalledWith('c1', 'What is on page 2?', selection, undefined, undefined));
    expect(setup).not.toHaveBeenCalled();
  });

  it('keeps the question and creates no turn when preparation is declined', async () => {
    const { chat, consent } = await attach(async () => false);
    await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled());
    expect(chat.queue).not.toHaveBeenCalled();
    expect(consent).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('What is on page 2?')).toBeTruthy();
  });

  it('Stop cancels the preparation as well as any stream', async () => {
    const cancelPreparation = jest.fn();
    const { chat } = await attach(() => new Promise<boolean>(() => {}), { onCancelPreparation: cancelPreparation });
    await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Stop answering' }));
    expect(cancelPreparation).toHaveBeenCalledTimes(1);
    expect(chat.cancel).toHaveBeenCalledTimes(1);
  });
});

describe('a question that could not be sent', () => {
  const pending = (extra: Partial<ChatTurn> = {}): ChatTurn => ({ id: 'q1', requestId: 'r-q1', prompt: 'hi', answer: '', status: 'queued', createdAt: 2, ...extra });
  function unsent(extra: Partial<ChatTurn> = {}) {
    const chat = service([pending(extra)]) as ChatService & { cancel: jest.Mock; queue: jest.Mock; send: jest.Mock; cancelQueued: jest.Mock };
    (chat as unknown as { cancelQueued: jest.Mock }).cancelQueued = jest.fn(async () => undefined);
    return chat;
  }

  it('shows one compact not-sent line with retry and remove, not a stack of large buttons', async () => {
    const chat = unsent();
    const consent = jest.fn(async () => ({ id: 'k' }) as never);
    await open(chat, { requestConsent: consent });
    expect(await screen.findByText('Not sent. Check your connection.')).toBeTruthy();
    for (const old of ['Waiting to send', 'Review and send', 'Send when online', 'Cancel question'])
      expect(screen.queryByText(old)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try sending again' }));
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith('c1', 'q1', expect.anything()));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove unsent question' }));
    await waitFor(() => expect(chat.cancelQueued).toHaveBeenCalledWith('c1', 'q1'));
  });

  it('says an approved question goes out when the connection returns, and can still be removed', async () => {
    const chat = unsent({ approval: { id: 'a', ownerId: 'o', conversationId: 'c1', requestId: 'r-q1', prompt: 'hi', expiresAt: 9e15 } as ChatTurn['approval'] });
    await open(chat, { requestConsent: jest.fn(async () => null) });
    expect(await screen.findByText('Will send when connected.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try sending again' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove unsent question' }));
    await waitFor(() => expect(chat.cancelQueued).toHaveBeenCalledWith('c1', 'q1'));
  });
});
