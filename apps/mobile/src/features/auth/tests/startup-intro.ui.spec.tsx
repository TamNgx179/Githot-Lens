import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { AuthRoot } from '../screens/AuthScreen';
jest.mock('../../../app/auth-runtime', () => ({ authManager: {}, authApi: null, accountActions: null }));
jest.mock('../context/AuthProvider', () => ({ useAuth: () => ({ user: {}, status: 'authenticated' }) }));
jest.mock('../services/auth-flow', () => ({ showAuthenticatedHome: () => true, readAuthAction: () => null }));
jest.mock('../services/google-sign-in', () => ({ signInWithGoogle: jest.fn() }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../../app/navigation/MainNavigator', () => ({ MainNavigator: () => null }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ ...mockPrefs, t: (en: string) => en }) }));
jest.mock('../components/IntroAnimation', () => ({ IntroAnimation: ({ onDone }: any) => { const { Text } = require('react-native'); return <Text onPress={onDone}>intro</Text>; } }));
let mockPrefs: any; const markIntroSeen = jest.fn();
beforeEach(() => { mockPrefs = { timezoneReady: false, introSeen: undefined, markIntroSeen }; });
afterEach(() => { cleanup(); jest.useRealTimers(); jest.clearAllMocks(); });
it('plays once on the first launch and records it before the animation ends', async () => {
  const view = await render(<AuthRoot />);
  expect(screen.getByTestId('startup-cover', { includeHiddenElements: true })).toBeTruthy(); expect(screen.queryByText('intro')).toBeNull();
  mockPrefs = { ...mockPrefs, timezoneReady: true }; await view.rerender(<AuthRoot />);
  expect(screen.getByText('intro')).toBeTruthy(); expect(markIntroSeen).toHaveBeenCalledTimes(1);
  mockPrefs = { ...mockPrefs, introSeen: true }; await view.rerender(<AuthRoot />);
  expect(screen.getByText('intro')).toBeTruthy();
  await fireEvent.press(screen.getByText('intro')); expect(screen.queryByTestId('startup-cover')).toBeNull();
});
it('never mounts the intro on later launches', async () => {
  const view = await render(<AuthRoot />);
  mockPrefs = { ...mockPrefs, timezoneReady: true, introSeen: true }; await view.rerender(<AuthRoot />);
  expect(screen.queryByText('intro')).toBeNull(); expect(screen.queryByTestId('startup-cover')).toBeNull(); expect(markIntroSeen).not.toHaveBeenCalled();
});
it('does not block sign-in when storage never answers', async () => {
  jest.useFakeTimers(); await render(<AuthRoot />);
  await act(async () => { jest.advanceTimersByTime(3500); });
  expect(screen.queryByTestId('startup-cover')).toBeNull();
});
