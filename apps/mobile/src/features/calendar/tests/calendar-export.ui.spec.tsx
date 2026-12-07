import React from 'react';
import { Platform } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { CalendarExportButton } from '../components/CalendarExportButton';
import type { CalendarExport } from '../services/calendar-api';

let mockOwner = 'owner-one', mockEpoch = 1;
const mockExport = jest.fn(), mockRequest = jest.fn(), mockCreate = jest.fn(), mockWrite = jest.fn(), mockDelete = jest.fn();
jest.mock('../../../app/auth-runtime', () => ({ authManager: {
  getSnapshot: () => ({ user: { id: mockOwner } }),
  get sessionEpoch() { return mockEpoch; },
  authorized: (operation: (access: string) => unknown) => operation('synthetic-access'),
} }));
jest.mock('../services/calendar-runtime', () => ({ calendarApi: { exportCached: () => mockExport() } }));
jest.mock('expo-file-system/legacy', () => ({ StorageAccessFramework: {
  requestDirectoryPermissionsAsync: () => mockRequest(),
  createFileAsync: (...args: unknown[]) => mockCreate(...args),
  writeAsStringAsync: (...args: unknown[]) => mockWrite(...args),
  deleteAsync: (...args: unknown[]) => mockDelete(...args),
} }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const data: CalendarExport = { generation: 2, calendarName: 'Lịch thử', startDate: '2026-12-07', endDate: '2026-12-14',
  partial: true, truncated: false, items: [{ title: 'Họp kiểm thử', date: '2026-12-08', endDate: '2026-12-08',
    start: '09:00', end: '10:00', allDay: false, timezone: 'Asia/Bangkok', location: 'Phòng A3', note: '=1+2' }] };
const tree = (source: 'google' | 'device', generation = 2) => <PaperProvider settings={{ icon: () => null }}>
  <CalendarExportButton generation={generation} deviceSnapshot={source === 'device' ? data : undefined} />
</PaperProvider>;
async function open(source: 'google' | 'device') {
  const view = await render(tree(source));
  await fireEvent.press(screen.getByRole('button', { name: source === 'device' ? 'Export device calendar' : 'Export Google Calendar' }));
  expect(screen.getByRole('button', { name: 'Save CSV' })).toBeEnabled();
  expect(mockRequest).not.toHaveBeenCalled();
  return view;
}
beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.clearAllMocks();
  [mockExport, mockRequest, mockCreate, mockWrite, mockDelete].forEach(mock => mock.mockReset());
  mockOwner = 'owner-one'; mockEpoch = 1;
  mockExport.mockResolvedValue(data); mockRequest.mockResolvedValue({ granted: true, directoryUri: 'content://qa/tree' });
  mockCreate.mockResolvedValue('content://qa/file.csv'); mockWrite.mockResolvedValue(undefined); mockDelete.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

it.each(['google', 'device'] as const)('saves the %s snapshot through the native picker with accented CSV text', async source => {
  await open(source);
  await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockCreate).toHaveBeenCalledWith('content://qa/tree', 'Lens-Calendar-2026-12-07-2026-12-14.csv', 'text/csv');
  expect(mockWrite).toHaveBeenCalledWith('content://qa/file.csv', expect.stringContaining('"Họp kiểm thử"'));
  expect(mockWrite.mock.calls[0][1]).toContain('"\'=1+2"');
  expect(mockWrite.mock.calls[0][1].charCodeAt(0)).toBe(0xfeff);
  expect(screen.getByText('CSV saved.')).toBeTruthy();
  expect(mockExport).toHaveBeenCalledTimes(source === 'device' ? 0 : 2);
});
it('writes nothing when the directory picker is cancelled and allows a later retry', async () => {
  mockRequest.mockResolvedValueOnce({ granted: false });
  await open('device');
  await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  expect(mockCreate).not.toHaveBeenCalled(); expect(mockWrite).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save CSV' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  expect(screen.getByText('CSV saved.')).toBeTruthy();
});
it.each(['owner', 'generation', 'epoch'] as const)('does not write a stale snapshot after %s changes during folder selection', async change => {
  let finish!: (result: unknown) => void;
  mockRequest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = await open('device');
  await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  if (change === 'owner') mockOwner = 'owner-two';
  if (change === 'epoch') mockEpoch++;
  if (change === 'generation') await view.rerender(tree('device', 3));
  await act(async () => finish({ granted: true, directoryUri: 'content://qa/tree' }));
  expect(mockCreate).not.toHaveBeenCalled(); expect(mockWrite).not.toHaveBeenCalled();
  expect(screen.queryByText('CSV saved.')).toBeNull();
});
it('restores the export action after a native picker failure', async () => {
  mockRequest.mockRejectedValueOnce(new Error('synthetic picker failure'));
  await open('device'); await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  expect(screen.getByText('Could not export the saved calendar data.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save CSV' })).toBeEnabled();
  expect(mockCreate).not.toHaveBeenCalled();
});
it('removes the incomplete output when writing fails and never shows success', async () => {
  mockWrite.mockRejectedValueOnce(new Error('synthetic disk failure'));
  await open('device'); await fireEvent.press(screen.getByRole('button', { name: 'Save CSV' }));
  expect(mockDelete).toHaveBeenCalledWith('content://qa/file.csv');
  expect(screen.queryByText('CSV saved.')).toBeNull();
  expect(screen.getByText('Could not export the saved calendar data.')).toBeTruthy();
});
