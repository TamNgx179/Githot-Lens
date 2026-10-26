import React from 'react';
import { Text } from 'react-native';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PreferencesProvider, usePreferences } from '../PreferencesProvider';
import { TimezoneSetting } from '../TimezoneSetting';
import { setAppTimezonePreference, appTimezone } from '../timezone';
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../../feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockFeedback }) }));
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => ({ execAsync: async () => {}, getFirstAsync: async () => mockSaved ? { value: mockSaved } : null,
  runAsync: async (_sql: string, value: string) => { if (mockFail) throw new Error('disk full'); mockSaved = value; } }) }));
const mockFeedback = jest.fn();
let mockSaved: string | null = null, mockFail = false;
function Probe() { const prefs = usePreferences(); return <Text>{prefs.effectiveTimezone}</Text>; }
const show = () => render(<PreferencesProvider><TimezoneSetting /><Probe /></PreferencesProvider>);
beforeEach(() => { mockSaved = null; mockFail = false; mockFeedback.mockClear(); setAppTimezonePreference('system'); });
afterEach(() => { cleanup(); setAppTimezonePreference('system'); });
async function open() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Time zone' })).toBeEnabled());
  await fireEvent.press(screen.getByRole('button', { name: 'Time zone' }));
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
