import React from 'react';
import { Text } from 'react-native';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PreferencesProvider, usePreferences } from '../PreferencesProvider';
import { TimezoneSetting } from '../TimezoneSetting';
import { setAppTimezonePreference, appTimezone } from '../timezone';
import * as timezoneCatalog from '../timezone';
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockFeedback }) }));
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => {
  mockOpenCount++;
  if (mockStaleReopen && mockOpenCount > 1) return { execAsync: async () => { throw new Error('NativeDatabase.execAsync rejected: java.lang.NullPointerException'); } };
  return { execAsync: async () => {}, getFirstAsync: async () => mockSaved ? { value: mockSaved } : null,
    runAsync: async (_sql: string, value: string) => { if (mockFail) throw new Error('disk full'); if (mockSaveGate) await mockSaveGate; mockSaved = value; }, closeAsync: async () => { mockCloseCount++; } };
} }));
const mockFeedback = jest.fn();
let mockSaved: string | null = null, mockFail = false;
let mockSaveGate: Promise<void> | null = null;
let mockOpenCount = 0, mockStaleReopen = false;
let mockCloseCount = 0;
function Probe() { const prefs = usePreferences(); return <Text>{prefs.effectiveTimezone}</Text>; }
const show = () => render(<PreferencesProvider><TimezoneSetting /><Probe /></PreferencesProvider>);
beforeEach(() => { mockSaved = null; mockFail = false; mockSaveGate = null; mockOpenCount = 0; mockCloseCount = 0; mockStaleReopen = false; mockFeedback.mockClear(); setAppTimezonePreference('system'); });
afterEach(() => { cleanup(); setAppTimezonePreference('system'); jest.restoreAllMocks(); });
async function open() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Time zone' })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Time zone' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose manually' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Select time zone' }));
}
it('defaults to follow device, searches, persists manual zone and restores it after restart', async () => {
  mockSaved = JSON.stringify({ mode: 'dark', language: 'en' });
  await show(); await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'New York');
  await fireEvent.press(screen.getByText('America/New_York'));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockFeedback).toHaveBeenCalledWith('Time zone saved', 'success'));
  expect(JSON.parse(mockSaved!)).toEqual({ mode: 'dark', language: 'en', timezone: 'America/New_York' });
  await cleanup(); setAppTimezonePreference('system'); await show();
  await waitFor(() => expect(appTimezone()).toBe('America/New_York'));
});
it('cancel and empty search never write preferences', async () => {
  await show(); await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'not-a-zone-123');
  expect(screen.getByText('No time zones found')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(mockSaved).toBeNull(); expect(mockFeedback).not.toHaveBeenCalled();
});
it('failed persistence preserves the prior zone and offers retry without false success', async () => {
  mockSaved = JSON.stringify({ mode: 'light', language: 'en', timezone: 'UTC' }); mockFail = true;
  await show(); await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'New York'); await fireEvent.press(screen.getByText('America/New_York'));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockFeedback).toHaveBeenCalledWith('Could not save time zone. Try again.', 'error'));
  expect(appTimezone()).toBe('UTC'); expect(JSON.parse(mockSaved!).timezone).toBe('UTC');
  mockFail = false; await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(appTimezone()).toBe('America/New_York'));
});
it('pins the saved manual choice, exposes radio state and closes without writing', async () => {
  mockSaved = JSON.stringify({ mode: 'dark', language: 'en', timezone: 'Pacific/Honolulu' });
  const original = mockSaved;
  jest.spyOn(timezoneCatalog, 'supportedTimezones').mockReturnValue(['UTC']);
  jest.spyOn(timezoneCatalog, 'availableTimezones').mockResolvedValue(['UTC']);
  await show(); await open();
  await waitFor(() => expect(screen.queryByLabelText('Loading time zones')).toBeNull());
  expect(screen.getByRole('radio', { name: 'Pacific/Honolulu' })).toBeChecked();
  expect(screen.getByText('Current offset · UTC−10:00')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Time zone', expanded: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Close time zone' }));
  expect(screen.queryByRole('radio', { name: 'Pacific/Honolulu' })).toBeNull();
  expect(mockSaved).toBe(original);
});
it('shows catalog failure and retries while retaining a selectable fallback', async () => {
  jest.spyOn(timezoneCatalog, 'availableTimezones').mockRejectedValueOnce(new Error('catalog unavailable')).mockResolvedValueOnce(['UTC', 'Pacific/Honolulu']);
  await show(); await open();
  await screen.findByText('Some regions could not be loaded. Search by IANA name or retry.');
  await fireEvent.press(screen.getByRole('button', { name: 'Retry list' }));
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'Honolulu');
  expect(await screen.findByRole('radio', { name: 'Pacific/Honolulu' })).toBeTruthy();
  expect(mockSaved).toBeNull();
});
it('ignores a catalog reply from a closed picker after reopening', async () => {
  let release!: (zones: string[]) => void;
  jest.spyOn(timezoneCatalog, 'supportedTimezones').mockReturnValue(['UTC']);
  jest.spyOn(timezoneCatalog, 'availableTimezones').mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce(['Pacific/Honolulu']);
  await show(); await open();
  await fireEvent.press(screen.getByRole('button', { name: 'Close time zone' })); await open();
  await screen.findByRole('radio', { name: 'Pacific/Honolulu' });
  release(['America/Los_Angeles']);
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Pacific/Honolulu' })).toBeTruthy());
  expect(screen.queryByRole('radio', { name: 'America/Los_Angeles' })).toBeNull();
});
it('uses Vietnamese readable regions in dark mode and keeps selection until explicit save', async () => {
  mockSaved = JSON.stringify({ mode: 'dark', language: 'vi', timezone: 'UTC' });
  await show();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Múi giờ' })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Múi giờ' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Tự chọn múi giờ' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Chọn múi giờ' }));
  await fireEvent.changeText(screen.getByLabelText('Tìm vùng hoặc thành phố'), 'viet nam');
  const region = screen.getAllByRole('radio').find(item => ['Asia/Saigon', 'Asia/Ho_Chi_Minh'].includes(item.props.accessibilityLabel));
  expect(region).toBeTruthy(); await fireEvent.press(region!);
  expect(screen.getByText('Độ lệch hiện tại · UTC+07:00')).toBeTruthy();
  expect(JSON.parse(mockSaved!).timezone).toBe('UTC');
  await fireEvent.press(screen.getByRole('radio', { name: 'Theo thiết bị' }));
  expect(screen.getByRole('radio', { name: 'Theo thiết bị' })).toBeChecked();
  await fireEvent.press(screen.getByRole('button', { name: 'Hủy' }));
  expect(JSON.parse(mockSaved!).timezone).toBe('UTC');
});
it('blocks dismiss and duplicate submission until local persistence acknowledges the save', async () => {
  let release!: () => void;
  mockSaveGate = new Promise(resolve => { release = resolve; });
  await show(); await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'New York');
  await fireEvent.press(screen.getByRole('radio', { name: 'America/New_York' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close time zone' })).toBeDisabled();
  expect(mockSaved).toBeNull(); expect(mockFeedback).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mockFeedback).toHaveBeenCalledWith('Time zone saved', 'success'));
  expect(JSON.parse(mockSaved!).timezone).toBe('America/New_York');
});
it('gates a live-search dropdown behind manual mode and retains the draft choice across modes', async () => {
  // Keep this interaction test independent of the host date and daylight-saving season.
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-07-01T12:00:00Z'));
  jest.spyOn(timezoneCatalog, 'supportedTimezones').mockReturnValue(['UTC', 'America/New_York', 'Asia/Bangkok']);
  jest.spyOn(timezoneCatalog, 'availableTimezones').mockResolvedValue(['UTC', 'America/New_York', 'Asia/Bangkok']);
  await show();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Time zone' })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Time zone' }));
  expect(screen.getByRole('radio', { name: 'Follow device' })).toBeChecked();
  expect(screen.queryByRole('button', { name: 'Select time zone' })).toBeNull();
  expect(screen.queryByLabelText('Search region or city')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose manually' }));
  expect(screen.getByRole('radio', { name: 'Choose manually' })).toBeChecked();
  expect(screen.queryByLabelText('Search region or city')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Select time zone' }));
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'new y');
  expect(screen.getByRole('radio', { name: 'America/New_York' })).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'Asia/Bangkok' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'America/New_York' }));
  expect(screen.queryByLabelText('Search region or city')).toBeNull();
  expect(screen.getByRole('button', { name: 'Select time zone', expanded: false })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: 'Follow device' }));
  expect(screen.queryByRole('button', { name: 'Select time zone' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Choose manually' }));
  expect(screen.getByText('Current offset · UTC−04:00')).toBeTruthy();
  expect(mockSaved).toBeNull();
});
it('lets users scroll to later regions without entering a search query', async () => {
  const zones = timezoneCatalog.supportedTimezones().slice(0, 60);
  expect(zones).toHaveLength(60);
  const last = zones[zones.length - 1];
  jest.spyOn(timezoneCatalog, 'supportedTimezones').mockReturnValue(zones);
  jest.spyOn(timezoneCatalog, 'availableTimezones').mockResolvedValue(zones);
  await show(); await open();
  expect(screen.queryByRole('radio', { name: last })).toBeNull();
  await fireEvent.scroll(screen.getByLabelText('Available time zones'), { nativeEvent: {
    contentOffset: { y: 800, x: 0 }, layoutMeasurement: { height: 260, width: 300 }, contentSize: { height: 1000, width: 300 },
  } });
  await fireEvent.press(screen.getByRole('radio', { name: last }));
  expect(screen.queryByLabelText('Search region or city')).toBeNull();
  expect(mockSaved).toBeNull();
});
it('saves system and manual zones without reopening a native handle that may already be released', async () => {
  mockStaleReopen = true;
  await show(); await open();
  await fireEvent.press(screen.getByRole('radio', { name: 'Follow device' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mockFeedback).toHaveBeenCalledWith('Time zone saved', 'success'));
  expect(JSON.parse(mockSaved!).timezone).toBe('system');
  await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'New York');
  await fireEvent.press(screen.getByRole('radio', { name: 'America/New_York' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(JSON.parse(mockSaved!).timezone).toBe('America/New_York'));
  expect(appTimezone()).toBe('America/New_York');
  expect(mockOpenCount).toBe(1);
});
it('drains an accepted preference write before closing the owned connection on unmount', async () => {
  let release!: () => void;
  mockSaveGate = new Promise(resolve => { release = resolve; });
  const view = await show(); await open();
  await fireEvent.changeText(screen.getByLabelText('Search region or city'), 'New York');
  await fireEvent.press(screen.getByRole('radio', { name: 'America/New_York' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await view.unmount();
  expect(mockCloseCount).toBe(0);
  release();
  await waitFor(() => expect(mockCloseCount).toBe(1));
  expect(JSON.parse(mockSaved!).timezone).toBe('America/New_York');
  expect(mockOpenCount).toBe(1);
});
