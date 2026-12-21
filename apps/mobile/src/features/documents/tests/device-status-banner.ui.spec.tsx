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
const show = (readStatus: () => Promise<DeviceStatusSnapshot>, intervalMs?: number, active = true) =>
  render(<PaperProvider settings={{ icon: () => null }}><DeviceStatusBanner readStatus={readStatus} intervalMs={intervalMs} active={active} /></PaperProvider>);

afterEach(() => { jest.useRealTimers(); });

it('renders nothing while the device is healthy', async () => {
  const read = jest.fn(async () => healthy);
  await show(read);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(screen.queryAllByText(/./)).toHaveLength(0);
});

it('shows one clear line: the most severe condition only', async () => {
  await show(async () => ({ ...healthy, state: { ...healthy.state, thermal: 'severe', batteryPercent: 10 }, network: { connected: false, transport: 'none', metered: null } }));
  expect(await screen.findByText('Device is too hot. Processing is paused until it cools down.')).toBeTruthy();
  expect(screen.queryByText(/battery/i)).toBeNull();
  expect(screen.queryByText(/Offline/)).toBeNull();
});

it('puts a blocking storage problem ahead of a warm-device warning', async () => {
  await show(async () => ({ ...healthy, availableStorageBytes: 1, state: { ...healthy.state, thermal: 'moderate' } }));
  expect(await screen.findByText('Storage almost full.')).toBeTruthy();
  expect(screen.queryByText(/warm/)).toBeNull();
});

it('stays hidden and does not sample the device while nothing is processing (idle Documents tab)', async () => {
  jest.useFakeTimers();
  const read = jest.fn(async () => ({ ...healthy, state: { ...healthy.state, thermal: 'severe' as const } }));
  await show(read, 1_000, false);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(read).not.toHaveBeenCalled();
  expect(screen.queryAllByText(/./)).toHaveLength(0);
});

it('refreshes on an interval and clears warnings once the device recovers', async () => {
  jest.useFakeTimers();
  const read = jest.fn<Promise<DeviceStatusSnapshot>, []>()
    .mockResolvedValueOnce({ ...healthy, availableStorageBytes: 1 })
    .mockResolvedValue(healthy);
  await show(read, 1_000);
  expect(await screen.findByText('Storage almost full.')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_000); });
  await waitFor(() => expect(screen.queryByText('Storage almost full.')).toBeNull());
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps the last warnings when a reading fails and stops sampling after unmount', async () => {
  jest.useFakeTimers();
  const read = jest.fn<Promise<DeviceStatusSnapshot>, []>()
    .mockResolvedValueOnce({ ...healthy, state: { ...healthy.state, batterySaver: true } })
    .mockRejectedValue(new Error('binder died'));
  const view = await show(read, 1_000);
  expect(await screen.findByText('Battery saver is on. Processing more slowly.')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_000); });
  expect(screen.getByText('Battery saver is on. Processing more slowly.')).toBeTruthy();
  await view.unmount();
  const calls = read.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(read).toHaveBeenCalledTimes(calls);
});
