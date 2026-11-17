import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { ChatScreen } from '../screens/ChatScreen';
import { ChatService } from '../services/chat-service';
import { ChatRequestGate } from '../services/chat-policy';
import { cloneConversation, type ChatStore, type Conversation } from '../types/chat.types';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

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
  const create = () => new ChatService({ store, transport, session: { ownerId: 'owner-a', isCurrent: () => true }, gate: new ChatRequestGate(), createId: () => `chat-${++id}`, now: () => Date.now() });
  return { create, store, records, transport };
}
const show = (service: ChatService) => render(<PaperProvider settings={{ icon: () => null }}><ChatScreen service={service} /></PaperProvider>);
async function select(title: string) {
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await waitFor(() => expect(screen.getByRole('button', { name: title })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: title }));
}

it('saves a Vietnamese draft and restores its diacritics after remounting', async () => {
  const setup = fixture(); const mounted = await show(setup.create());
  const draft = 'Ngày mai mình họp với Đặng Nguyễn lúc mấy giờ?';
  await fireEvent.changeText(screen.getByLabelText('Question'), draft);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(screen.getByText('Draft saved.')).toBeTruthy());
  expect([...setup.records.values()][0].turns).toHaveLength(0); expect(setup.transport.stream).not.toHaveBeenCalled();
  await mounted.unmount(); await show(setup.create()); await select(draft);
  await waitFor(() => expect(screen.getByDisplayValue(draft)).toBeTruthy());

});

it('retains edited text and the previous saved draft if persistence fails', async () => {
  const setup = fixture(); const service = setup.create();
  const conversation = await service.create(); await service.saveDraft(conversation.id, 'Earlier saved text');
  await show(service); await select('Earlier saved text');
  await fireEvent.changeText(screen.getByLabelText('Question'), 'Keep my edited text');
  jest.spyOn(setup.store, 'replace').mockResolvedValueOnce(false);
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(screen.getByText(/Not completed/)).toBeTruthy());
  expect(screen.getByDisplayValue('Keep my edited text')).toBeTruthy();
  expect(setup.records.get(conversation.id)?.composerDraft?.text).toBe('Earlier saved text');
  expect(screen.queryByText('Draft saved.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Chat history' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Restore draft' }));
  expect(screen.getByDisplayValue('Earlier saved text')).toBeTruthy();
});

it('keeps separate unsaved edits when navigating among saved conversations', async () => {
  const setup = fixture(); const service = setup.create();
  const first = await service.create(); await service.saveDraft(first.id, 'First saved draft');
  const second = await service.create(); await service.saveDraft(second.id, 'Second saved draft');
  await show(service); await select('First saved draft');
  await fireEvent.changeText(screen.getByLabelText('Question'), 'First unsaved edit');
  await select('Second saved draft'); await waitFor(() => expect(screen.getByDisplayValue('Second saved draft')).toBeTruthy());
  await select('First saved draft'); expect(screen.getByDisplayValue('First unsaved edit')).toBeTruthy();
  expect(setup.transport.stream).not.toHaveBeenCalled();
});

it('restores document binding and blocks a stale document question instead of silently sending ordinary chat', async () => {
  const setup = fixture(); const service = setup.create(); const conversation = await service.create();
  await service.saveDraft(conversation.id, 'Question about the document', { documentId: 'document-synthetic', version: 4, name: 'My notes' });
  await render(<PaperProvider><ChatScreen service={service} canAskDocument={async () => false} /></PaperProvider>);
  await select('Question about the document');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask without document' })).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(screen.getByText(/Not completed/)).toBeTruthy());
  expect(setup.records.get(conversation.id)?.turns).toHaveLength(0);
  expect(screen.getByDisplayValue('Question about the document')).toBeTruthy();
});

it('consumes a draft when queued and does not restore it again as an unsent draft', async () => {
  const setup = fixture(); const service = setup.create(); const conversation = await service.create();
  await service.saveDraft(conversation.id, 'Queue this draft');
  const mounted = await show(service); await select('Queue this draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(setup.records.get(conversation.id)?.turns).toHaveLength(1));
  expect(setup.records.get(conversation.id)?.composerDraft).toBeUndefined();
  await mounted.unmount(); await show(setup.create()); await select('Queue this draft');
  await waitFor(() => expect(screen.getByLabelText('Question')).toHaveProp('value', ''));
  expect(setup.transport.stream).not.toHaveBeenCalled();
});
