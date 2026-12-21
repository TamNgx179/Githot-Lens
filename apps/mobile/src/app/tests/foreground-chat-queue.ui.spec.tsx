import React from 'react';
import { AppState } from 'react-native';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { useForegroundChatQueue } from '../use-foreground-chat-queue';
import { chatFixture } from '../../features/documents/tests/fixtures';
import type { LocalFeatures } from '../local-feature-runtime';

jest.mock('../../../modules/documents', () => ({ LensDocuments: { getNetworkState: () => ({ connected: mockConnected, transport: 'wifi', metered: false }) } }));
let mockConnected = false;
let fixture: ReturnType<typeof chatFixture>;
let resume: ((state: any) => void) | undefined;
const online = { capabilities: jest.fn(async () => ({ chat: true, ragAnswer: false, privateChat: true, disclosureVersion: 'integration-v1', provider: { blocked: false, id: 'codex' } })),
  rag: { canAsk: jest.fn(async () => false) } };
function Probe({ features }: { features: Pick<LocalFeatures, 'chat' | 'isCurrent' | 'onStop'> }) { useForegroundChatQueue(features, online); return null; }
beforeEach(() => {
  mockConnected = false; AppState.currentState = 'active'; fixture = chatFixture();
  online.capabilities.mockReset().mockResolvedValue({ chat: true, ragAnswer: false, privateChat: true, disclosureVersion: 'integration-v1', provider: { blocked: false, id: 'codex' } }); online.rag.canAsk.mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    resume = listener; return { remove: jest.fn() };
  });
});
afterEach(async () => { await cleanup(); fixture.close(); jest.restoreAllMocks(); });

it('resumes an approved question when connectivity returns; unapproved questions stay local', async () => {
  const conversation = await fixture.service.create();
  const turn = await fixture.service.queue(conversation.id, 'Approved public prompt');
  await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
  const other = await fixture.service.create();
  await fixture.service.queue(other.id, 'Not approved');
  const features = { ...fixture.identity, chat: fixture.service, onStop: () => () => {} };
  await render(<Probe features={features} />);
  expect(online.capabilities).not.toHaveBeenCalled();
  mockConnected = true;
  await act(async () => { resume?.('active'); });
  await waitFor(async () => expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('complete'));
  expect((await fixture.service.read(other.id)).turns[0].status).toBe('queued');
});

it('unmount stops future reconnect triggers', async () => {
  const conversation = await fixture.service.create();
  const turn = await fixture.service.queue(conversation.id, 'Keep local');
  await fixture.service.approve(conversation.id, turn.id, fixture.consent(conversation.id, turn));
  await render(<Probe features={{ ...fixture.identity, chat: fixture.service, onStop: () => () => {} }} />);
  await cleanup(); mockConnected = true;
  await act(async () => { resume?.('active'); });
  expect(online.capabilities).not.toHaveBeenCalled();
  expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
});
it.each(['provider', 'disclosure', 'privacy'])('does not resume a private request after %s eligibility changes', async change => {
  const conversation = await fixture.service.create();
  const turn = await fixture.service.queue(conversation.id, 'Keep this exact request private');
  await fixture.service.approve(conversation.id, turn.id, { ...fixture.consent(conversation.id, turn), providerId: 'codex', disclosureVersion: 'integration-v1', dataClass: 'private' });
  const cap = { chat: true, ragAnswer: false, privateChat: change !== 'privacy', disclosureVersion: change === 'disclosure' ? 'integration-v2' : 'integration-v1', provider: { blocked: false, id: change === 'provider' ? 'another-provider' : 'codex' } };
  online.capabilities.mockResolvedValue(cap);
  await render(<Probe features={{ ...fixture.identity, chat: fixture.service, onStop: () => () => {} }} />);
  mockConnected = true;
  await act(async () => { resume?.('active'); });
  await waitFor(() => expect(online.capabilities).toHaveBeenCalled());
  expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
});
