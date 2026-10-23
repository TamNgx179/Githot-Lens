import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DeviceStatusBanner } from '../components/DeviceStatusBanner';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));

const healthy: DeviceStatusSnapshot = {
  state: { totalRamBytes: 8e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none', foreground: true },
  availableStorageBytes: 5e9, network: { connected: true, transport: 'wifi', metered: false },
};
const show = (readStatus: () => Promise<DeviceStatusSnapshot>, intervalMs?: number) =>
  render(<PaperProvider settings={{ icon: () => null }}><DeviceStatusBanner readStatus={readStatus} intervalMs={intervalMs} /></PaperProvider>);

afterEach(() => { jest.useRealTimers(); });

it('renders nothing while the device is healthy', async () => {
  const read = jest.fn(async () => healthy);
  await show(read);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(screen.queryAllByText(/./)).toHaveLength(0);
});

it('shows heat, battery and offline warnings in both severities', async () => {
  await show(async () => ({ ...healthy, state: { ...healthy.state, thermal: 'severe', batteryPercent: 10 }, network: { connected: false, transport: 'none', metered: null } }));
  expect(await screen.findByText('Device is too hot. Processing is paused until it cools down.')).toBeTruthy();
  expect(screen.getByText('Battery is low. Processing is reduced to save power.')).toBeTruthy();
  expect(screen.getByText('No connection. On-device processing still works; AI and cloud need a connection.')).toBeTruthy();
});

it('refreshes on an interval and clears warnings once the device recovers', async () => {
  jest.useFakeTimers();
  const read = jest.fn<Promise<DeviceStatusSnapshot>, []>()
    .mockResolvedValueOnce({ ...healthy, availableStorageBytes: 1 })
    .mockResolvedValue(healthy);
  await show(read, 1_000);
  expect(await screen.findByText('Storage is almost full. Free space before adding files.')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_000); });
  await waitFor(() => expect(screen.queryByText('Storage is almost full. Free space before adding files.')).toBeNull());
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps the last warnings when a reading fails and stops sampling after unmount', async () => {
  jest.useFakeTimers();
  const read = jest.fn<Promise<DeviceStatusSnapshot>, []>()
    .mockResolvedValueOnce({ ...healthy, state: { ...healthy.state, batterySaver: true } })
    .mockRejectedValue(new Error('binder died'));
  const view = await show(read, 1_000);
  expect(await screen.findByText('Battery saver is on. Processing is reduced.')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_000); });
  expect(screen.getByText('Battery saver is on. Processing is reduced.')).toBeTruthy();
  await view.unmount();
  const calls = read.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(read).toHaveBeenCalledTimes(calls);
});
