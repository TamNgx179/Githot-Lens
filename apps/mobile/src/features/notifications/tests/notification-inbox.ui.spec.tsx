import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { PaperProvider } from 'react-native-paper';
const mockRequest = jest.fn();
const mockManager = { sessionEpoch: 1, authorized: (request: (token: string) => unknown) => request('synthetic') };
let mockOwner = 'owner-a';
jest.mock('../../auth/context/AuthProvider', () => ({
  useAuth: () => ({ user: { id: mockOwner }, manager: mockManager }),
}));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ t: (english: string) => english }),
}));
jest.mock('../../../shared/api/http-client', () => ({ createHttpClient: () => mockRequest }));
jest.mock('../../../shared/components/KeyboardSafeDialog', () => ({
  KeyboardSafeDialog: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null,
}));
process.env.EXPO_PUBLIC_API_URL = 'https://example.invalid';
const { useNotificationInbox } = require('../useNotificationInbox') as typeof import('../useNotificationInbox');

it('opens the inbox without marking read, decrements after a tap, and reloads on reopen', async () => {
  let read = false;
  mockRequest.mockImplementation(async (path: string, method: string) => {
    if (method === 'POST') { read = true; return { unread: 0 }; }
    return { unread: read ? 0 : 1, next: null, items: [{ id: 'id', jobId: 'job', createdAt: '2026-11-17T00:00:00Z', read }] };
  });
  const open = jest.fn();
  function View() {
    const [visible, setVisible] = useState(false);
    const inbox = useNotificationInbox(jobId => { open(jobId); setVisible(false); }, () => setVisible(true));
    return <>{inbox.bell}{visible && inbox.screen}</>;
  }
  await render(<PaperProvider settings={{ icon: () => null }}><View /></PaperProvider>);
  const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
  await fireEvent.press(bell);
  const item = await screen.findByRole('button', { name: 'Document result ready, unread' });
  expect(mockRequest.mock.calls.every(([, method]) => method === 'GET')).toBe(true);
  await waitFor(() => expect(item).toBeEnabled());
  await fireEvent.press(item);
  await waitFor(() => expect(open).toHaveBeenCalledWith('job'));
  expect(screen.queryByRole('button', { name: 'Notifications, 1 unread' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Notifications' }));
  expect(await screen.findByRole('button', { name: 'Document result ready, read' })).toBeTruthy();
});
