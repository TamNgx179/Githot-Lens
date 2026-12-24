import React from 'react';
import { AppState, Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import * as SecureStore from 'expo-secure-store';
import { UpdatePrompt } from '../UpdatePrompt';
import { checkUpdate, snoozeValue, UPDATE_URL } from '../update-check';
jest.mock('../update-check', () => ({ ...jest.requireActual('../update-check'), checkUpdate: jest.fn() }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ timezoneReady: mockReady, t: (en: string) => en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const check = checkUpdate as jest.Mock, get = SecureStore.getItemAsync as jest.Mock, set = SecureStore.setItemAsync as jest.Mock;
const update = { versionName: '9.9.9', versionCode: 999, required: false };
const show = async () => { await render(<PaperProvider settings={{ icon: () => null }}><UpdatePrompt /></PaperProvider>); await act(async () => {}); };
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })); };
let mockReady = true;
let resume: (state: string) => void;
beforeEach(() => {
  jest.clearAllMocks(); mockReady = true; get.mockResolvedValue(null); set.mockResolvedValue(undefined);
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => { resume = listener as never; return { remove: jest.fn() } as never; });
});
afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

it('announces a newer version and opens the fixed download link', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true); check.mockResolvedValue(update); await show();
  expect(screen.getByText('New version available')).toBeTruthy(); expect(screen.getByText(/9\.9\.9/)).toBeTruthy();
  await press('Update'); expect(open).toHaveBeenCalledWith(UPDATE_URL);
});
it('Later closes it and is remembered for the day', async () => {
  check.mockResolvedValue(update); await show(); await press('Later');
  expect(screen.queryByText('New version available')).toBeNull(); expect(set).toHaveBeenCalledWith('lens-update-later', snoozeValue(update as never));
  await cleanup(); get.mockResolvedValue(snoozeValue(update as never)); await show(); expect(screen.queryByText('New version available')).toBeNull();
});
it('a required update has no way around it, even after Later', async () => {
  check.mockResolvedValue({ ...update, required: true }); get.mockResolvedValue(snoozeValue(update as never)); await show();
  expect(screen.getByText('Update to continue')).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
});
it('does not ask the server again for hours once it has answered', async () => {
  check.mockResolvedValue(null); await show(); await act(async () => { resume('active'); }); expect(check).toHaveBeenCalledTimes(1);
  const now = Date.now(); jest.spyOn(Date, 'now').mockReturnValue(now + 6 * 3_600_000 + 1); await act(async () => { resume('active'); }); expect(check).toHaveBeenCalledTimes(2);
});
it('shows nothing when offline, and tries again when the app returns', async () => {
  check.mockResolvedValue(undefined); await show(); expect(screen.queryByText(/version/i)).toBeNull();
  check.mockResolvedValue(update); await act(async () => { resume('active'); }); await waitFor(() => expect(screen.getByText('New version available')).toBeTruthy());
  await press('Later'); await act(async () => { resume('active'); }); expect(check).toHaveBeenCalledTimes(2);
});
it('waits until the saved language is loaded', async () => {
  mockReady = false; check.mockResolvedValue(update); await show(); expect(screen.queryByText('New version available')).toBeNull();
});
it('gives the address when no browser opens', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('none')); check.mockResolvedValue(update); await show(); await press('Update');
  await waitFor(() => expect(screen.getByText(new RegExp(UPDATE_URL))).toBeTruthy());
});
