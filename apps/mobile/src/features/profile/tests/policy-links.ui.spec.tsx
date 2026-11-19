import React from 'react';
import { Linking } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react-native';
import { PolicyDialog } from '../components/PolicyDialog';
import { loadPublicAccountLinks } from '../services/public-account-links';
jest.mock('../services/public-account-links', () => ({ ...jest.requireActual('../services/public-account-links'), loadPublicAccountLinks: jest.fn() }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string, vi: string) => mockVi ? vi : en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
let mockVi = false;
const load = loadPublicAccountLinks as jest.Mock;
const show = (policy: 'privacy' | 'terms' | null = 'privacy') => <PaperProvider settings={{ icon: () => null }}><PolicyDialog policy={policy} onClose={jest.fn()} /></PaperProvider>;
beforeEach(() => { jest.clearAllMocks(); mockVi = false; load.mockReset(); load.mockResolvedValue({ privacyUrl: null, deletionUrl: null }); });
afterEach(() => { cleanup(); jest.restoreAllMocks(); });
it('shows unavailable configuration without an invented external action', async () => {
  await render(show());
  await screen.findByText('Public pages are not available yet. You can delete your account in Profile.');
  expect(screen.queryByRole('button', { name: 'Account deletion outside the app' })).toBeNull();
});
it('recovers load errors and opens approved policy links without sharing credentials', async () => {
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ privacyUrl: 'https://lens.example/privacy', deletionUrl: 'https://lens.example/delete' });
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler')).mockResolvedValue(undefined);
  await render(show());
  await screen.findByText('Could not load public links.');
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  const privacy = await screen.findByRole('button', { name: 'Read the full privacy policy' });
  await fireEvent.press(privacy);
  await screen.findByText('Could not open the link. Try again.');
  await fireEvent.press(screen.getByRole('button', { name: 'Account deletion outside the app' }));
  await waitFor(() => expect(open).toHaveBeenLastCalledWith('https://lens.example/delete'));
});
it('ignores late link responses after closing and does not fetch for Terms', async () => {
  let finish!: (value: unknown) => void;
  load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = await render(show());
  await screen.findByText('Loading public links…');
  await view.rerender(show('terms'));
  await act(async () => { finish({ privacyUrl: 'https://lens.example/late', deletionUrl: null }); });
  expect(await screen.findByText('Terms of use')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Read the full privacy policy' })).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
});
it('uses Vietnamese recovery copy and retains a close action', async () => {
  mockVi = true; load.mockRejectedValueOnce(new Error('offline'));
  await render(show());
  await screen.findByText('Chưa tải được liên kết công khai.');
  expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đóng' })).toBeTruthy();
});

it('late OS opening from a closed dialog cannot lock or unlock a newer dialog', async () => {
  load.mockResolvedValue({ privacyUrl: 'https://lens.example/privacy', deletionUrl: null });
  let oldDone!: () => void, newDone!: () => void;
  const open = jest.spyOn(Linking, 'openURL').mockImplementationOnce(() => new Promise<void>(resolve => { oldDone = resolve; }))
    .mockImplementationOnce(() => new Promise<void>(resolve => { newDone = resolve; })).mockResolvedValue(undefined);
  const view = await render(show());
  await fireEvent.press(await screen.findByRole('button', { name: 'Read the full privacy policy' }));
  await view.rerender(show(null)); await view.rerender(show());
  await fireEvent.press(await screen.findByRole('button', { name: 'Read the full privacy policy' }));
  expect(open).toHaveBeenCalledTimes(2);
  await act(async () => { oldDone(); });
  await fireEvent.press(screen.getByRole('button', { name: 'Read the full privacy policy' }));
  expect(open).toHaveBeenCalledTimes(2);
  await act(async () => { newDone(); });
  await fireEvent.press(screen.getByRole('button', { name: 'Read the full privacy policy' }));
  expect(open).toHaveBeenCalledTimes(3);
});
