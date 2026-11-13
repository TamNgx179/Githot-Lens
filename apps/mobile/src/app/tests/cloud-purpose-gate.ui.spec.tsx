import React from 'react';
import { AppState } from 'react-native';
import { Button, PaperProvider, Text } from 'react-native-paper';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CloudPurposeGate } from '../CloudPurposeGate';
import { parseCloudCapabilities } from '../../features/document-jobs/cloud-capabilities';
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const available = (ready: boolean) => parseCloudCapabilities({ version: 1, available: ready, intakeAvailable: true, mediaTypes: ['text/plain'],
  purposeSupport: Object.fromEntries(['extract-text', 'calendar-draft', 'rag-index'].map(purpose => [purpose,
    { configured: ready && purpose === 'extract-text', workerReady: ready && purpose === 'extract-text', available: ready && purpose === 'extract-text', reason: ready && purpose === 'extract-text' ? 'ready' : 'unsupported' }])) });
const action = jest.fn();
const content = (ready: boolean) => <><Text>Local documents stay usable</Text>{ready && <Button onPress={action}>Send checked text</Button>}</>;
const view = (api: any) => <PaperProvider settings={{ icon: () => null }}><CloudPurposeGate api={api} purpose="extract-text">{content}</CloudPurposeGate></PaperProvider>;
beforeEach(() => { AppState.currentState = 'active'; });
afterEach(() => { cleanup(); jest.restoreAllMocks(); action.mockClear(); });
it('keeps local documents visible while checking or unsupported; never exposes a send action', async () => {
  let resolve!: (value: any) => void;
  const api = { capabilities: () => new Promise<any>(done => { resolve = done; }) };
  await render(view(api));
  expect(screen.getByText('Local documents stay usable')).toBeTruthy();
  expect(screen.getByText('Checking server processing…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Send checked text' })).toBeNull();
  await act(async () => resolve(available(false)));
  await screen.findByText(/General document processing on the server is not available yet/);
  expect(screen.queryByRole('button', { name: 'Send checked text' })).toBeNull(); expect(action).not.toHaveBeenCalled();
});
it('offers explicit retry after a read error and enables only the ready action', async () => {
  const api = { capabilities: jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(available(true)) };
  await render(view(api)); await screen.findByText(/Could not check server processing/);
  expect(api.capabilities).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
  await screen.findByRole('button', { name: 'Send checked text' });
  expect(api.capabilities).toHaveBeenCalledTimes(2); expect(action).not.toHaveBeenCalled();
});
it('ignores a previous session response after its API object has been replaced', async () => {
  let resolve!: (value: any) => void;
  const old = { capabilities: () => new Promise<any>(done => { resolve = done; }) };
  const { rerender } = await render(view(old));
  await rerender(view({ capabilities: async () => available(false) }));
  await screen.findByText(/General document processing on the server is not available yet/);
  await act(async () => resolve(available(true)));
  expect(screen.queryByRole('button', { name: 'Send checked text' })).toBeNull();
});
it('checks again on foreground and removes send while backgrounded', async () => {
  let change!: (state: string) => void;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { change = callback as any; return { remove }; });
  const api = { capabilities: jest.fn().mockResolvedValueOnce(available(true)).mockResolvedValue(available(false)) };
  const { unmount } = await render(view(api)); await screen.findByRole('button', { name: 'Send checked text' });
  await act(async () => change('background'));
  expect(screen.queryByRole('button', { name: 'Send checked text' })).toBeNull();
  await act(async () => change('active'));
  await screen.findByText(/General document processing on the server is not available yet/);
  await unmount(); expect(remove).toHaveBeenCalledTimes(1);
});
