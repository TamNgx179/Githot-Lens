import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatDocumentsScreen } from '../screens/ChatDocumentsScreen';
import { ChatService } from '../services/chat-service';
import { ChatRequestGate } from '../services/chat-policy';
import { cloneConversation, type ChatConsent, type ChatStore, type ChatTransportInput, type ChatTurn, type Conversation } from '../types/chat.types';
import { ragUiFixture } from '../../documents/tests/rag-ui-fixture';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

function fixture() {
  const docs = ragUiFixture();
  const history = new Map<string, Conversation>();
  const store: ChatStore = {
    list: async (owner) => [...history.values()].filter((item) => item.ownerId === owner).map(({ turns, ...item }) => ({ ...item, turnCount: turns.length, latestStatus: turns.at(-1)?.status ?? null })),
    get: async (owner, id) => history.get(id)?.ownerId === owner ? cloneConversation(history.get(id)!) : null,
    insert: async (item) => { history.set(item.id, cloneConversation(item)); },
    replace: async (item, revision) => {
      if (history.get(item.id)?.revision !== revision || history.get(item.id)?.ownerId !== item.ownerId) return false;
      history.set(item.id, cloneConversation(item)); return true;
    },
    delete: async (owner, id) => { if (history.get(id)?.ownerId === owner) history.delete(id); },
    deleteAll: async (owner) => { for (const [id, item] of history) if (item.ownerId === owner) history.delete(id); },
  };
  const sent: ChatTransportInput[] = [];
  let id = 0;
  const chat = new ChatService({ store, session: { ownerId: 'owner-a', isCurrent: () => true },
    gate: new ChatRequestGate(), createId: () => `chat-${++id}`, now: () => Date.now(),
    transport: { async *stream(input) {
      sent.push(input);
      yield { type: 'sources', status: 'ok', documentId: docs.document.id, version: 1, sources: [{ chunkId: 'v1:p2:c1', page: 2 }] };
      yield { type: 'delta', text: 'Answer from the selected page [[v1:p2:c1]]' };
      yield { type: 'complete', citations: [{ chunkId: 'v1:p2:c1', page: 2 }] };
    } },
  });
  const consent = jest.fn(async (conversationId: string, turn: ChatTurn): Promise<ChatConsent> => ({
    id: 'synthetic-chat-consent', ownerId: 'owner-a', conversationId, requestId: turn.requestId,
    prompt: turn.prompt, rag: turn.rag ? { ...turn.rag } : undefined, disclosureVersion: 'v1', dataClass: 'demo', expiresAt: Date.now() + 60_000,
  }));
  const show = () => render(<PaperProvider settings={{ icon: () => null }}>
    <ChatDocumentsScreen service={chat} documents={docs.documents} ragTools={docs.tools} requestConsent={consent} />
  </PaperProvider>);
  return { ...docs, chat, sent, consent, history, show };
}

async function prepareDocument(setup: ReturnType<typeof fixture>) {
  await setup.show();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lecture notes' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select page 2' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Review and prepare selected pages' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue to consent and indexing' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask in chat' })).not.toBeDisabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Ask in chat' }));
}

async function ask(setup: ReturnType<typeof fixture>) {
  await prepareDocument(setup);
  await fireEvent.changeText(screen.getByLabelText('Question'), 'What does the selected page say?');
  await fireEvent.press(screen.getByRole('button', { name: 'Save question locally' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review and send' })).toBeTruthy());
  expect(setup.sent).toHaveLength(0);
  await fireEvent.press(screen.getByRole('button', { name: 'Review and send' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open page 2' })).toBeTruthy());
}

it('runs checked pages → consented index → queued question → consented chat → original source page', async () => {
  const setup = fixture(); await ask(setup);
  expect(setup.submit.mock.calls[0][0].chunks.map((chunk) => chunk.page)).toEqual([2]);
  expect(setup.sent).toHaveLength(1);
  expect(setup.sent[0]).toMatchObject({ prompt: 'What does the selected page say?', rag: { documentId: setup.document.id, version: 1 }, dataClass: 'demo' });
  expect(setup.sent[0].prompt).not.toContain('Content page');
  await fireEvent.press(screen.getByRole('button', { name: 'Open page 2' }));
  await waitFor(() => expect(screen.getByText('Content page two')).toBeTruthy());
  expect(screen.queryByText('Content page one')).toBeNull();
});

it('keeps the unsent chat draft while switching to documents and back', async () => {
  const setup = fixture(); await prepareDocument(setup);
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Keep my follow-up');
  await fireEvent.press(screen.getByRole('button', { name: 'Documents' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Chat' }));
  expect(screen.getByDisplayValue('Keep my follow-up')).toBeTruthy();
  expect(setup.sent).toHaveLength(0);
});

it('refuses to open an old citation after the document was corrected', async () => {
  const setup = fixture(); await ask(setup);
  await setup.documents.editPage(setup.document.id, 1, 2, 'Corrected text');
  await fireEvent.press(screen.getByRole('button', { name: 'Open page 2' }));
  await waitFor(() => expect(screen.getByText('The cited source has changed or is unavailable. Re-select the document before asking again.')).toBeTruthy());
  expect(screen.queryByText('Corrected text')).toBeNull();
  expect(screen.getByLabelText('Question')).toBeTruthy();
});

it('blocks a new document question after index expiry without switching silently to ordinary chat', async () => {
  const setup = fixture(); await prepareDocument(setup);
  setup.expire();
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Preserve this question');
  await fireEvent.press(screen.getByRole('button', { name: 'Save question locally' }));
  await waitFor(() => expect(screen.getByText(/The operation did not complete/)).toBeTruthy());
  expect(setup.sent).toHaveLength(0); expect(setup.history.size).toBe(0);
  expect(screen.getByDisplayValue('Preserve this question')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Ask without the document' })).toBeTruthy();
});
