import React from 'react';
import * as Native from 'react-native';
import { act, render, screen, fireEvent } from '@testing-library/react-native';
import { MD3DarkTheme, PaperProvider } from 'react-native-paper';
import { CalendarScreen } from '../screens/CalendarScreen';
jest.mock('../hooks/useCalendar', () => ({ useCalendar: () => mockGoogle }));
jest.mock('../hooks/useDeviceCalendar', () => ({ useDeviceCalendar: () => mockDevice }));
jest.mock('../hooks/useCalendarSource', () => ({ useCalendarSource: () => {
  const [source, update] = require('react').useState(mockInitialSource);
  return { source, sourceError: null, setSource: async (next: string) => { update(next); return true; } };
} }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: mockLanguage, t: (en: string, vi: string) => mockLanguage === 'vi' ? vi : en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../components/GoogleCalendarIcon', () => ({ GoogleCalendarIcon: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad' }));
let mockInitialSource = 'google';
let mockLanguage = 'en';
const mockGoogle: any = { status: { status: 'connected', calendarId: 'google-1', calendarName: 'My Google', accountEmail: 'calendar-owner@example.com', timezone: 'UTC', generation: 2 }, events: [], options: [], page: null,
  busy: false, error: null, readError: null, actionError: null, operation: null, connect: jest.fn(), refresh: jest.fn(), inspect: jest.fn(), showCalendars: jest.fn(), select: jest.fn(), moreCalendars: jest.fn(), disconnect: jest.fn(), submit: jest.fn(), retryOperation: jest.fn() };
const mockDevice: any = { binding: null, options: [], events: [], busy: false, error: null, updatedAt: null, restored: true,
  refresh: jest.fn(), showCalendars: jest.fn(), select: jest.fn(), disconnect: jest.fn(), submit: jest.fn() };
const show = (dark = false) => render(<PaperProvider theme={dark ? MD3DarkTheme : undefined} settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
beforeEach(() => {
  jest.clearAllMocks(); mockInitialSource = 'google'; mockLanguage = 'en'; mockDevice.binding = null; mockDevice.options = []; mockDevice.error = null; mockGoogle.options = [];
  mockGoogle.error = null; mockGoogle.readError = null; mockGoogle.actionError = null; mockGoogle.events = [];
  mockGoogle.operation = null; mockGoogle.syncing = false; mockGoogle.syncCooldown = false; mockGoogle.refreshing = false; mockGoogle.busy = false; mockDevice.refreshing = false;
  mockGoogle.submit.mockResolvedValue({ state: 'pending' }); mockDevice.submit.mockResolvedValue({ saved: true });
  mockGoogle.status = { status: 'connected', calendarId: 'google-1', calendarName: 'My Google', accountEmail: 'calendar-owner@example.com', timezone: 'UTC', generation: 2 };
  mockGoogle.select.mockResolvedValue(mockGoogle.status); mockGoogle.disconnect.mockResolvedValue(true);
  mockDevice.select.mockImplementation(async (item: any) => { mockDevice.binding = item; return item; }); mockDevice.disconnect.mockResolvedValue(true);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
it('shows inline sync feedback without removing the existing day event cards', async () => {
  mockGoogle.refreshing = true;
  mockGoogle.events = [{ id: 'retained', title: 'Retained task', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00' }];
  await show(); expect(screen.getByLabelText('Syncing calendar')).toBeTruthy(); expect(screen.getByText('Retained task')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh calendar' })); expect(mockGoogle.refresh).not.toHaveBeenCalled();
});
it('keeps automatic sync silent and removes the cooldown countdown without hiding events', async () => {
  mockGoogle.syncing = true; mockGoogle.busy = true; mockGoogle.syncCooldown = true;
  mockGoogle.status.retryAt = new Date(Date.now() + 60000).toISOString();
  mockGoogle.events = [{ id: 'retained', title: 'Quiet update', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00' }];
  await show();
  expect(screen.getByText('Quiet update')).toBeTruthy(); expect(screen.queryByLabelText('Syncing calendar')).toBeNull();
  expect(screen.queryByText('Updating events…')).toBeNull(); expect(screen.queryByText(/Refresh available in/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).not.toBeDisabled();
});
it('closes details using the header icon with no footer Close label', async () => {
  mockGoogle.events = [{ id: 'details', title: 'Header close', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: true, etag: 'v1' }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Header close, 09:00, View details' }));
  expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Delete event' })).toBeTruthy();
  expect(screen.queryByText('Close')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' })); expect(screen.queryByRole('header', { name: 'Header close' })).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('requires source-named confirmation before deleting and blocks dismissal while deleting', async () => {
  mockGoogle.events = [{ id: 'delete-me', title: 'Delete task', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: true, etag: 'v1' }];
  mockGoogle.submit.mockResolvedValue({ state: 'pending' });
  const view = await show();
  await fireEvent.press(screen.getByRole('button', { name: 'Delete task, 09:00, View details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Delete event' }));
  expect(screen.getByText(/This event will also be deleted from Google Calendar/)).toBeTruthy(); expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm delete' }));
  expect(mockGoogle.submit).toHaveBeenCalledTimes(1); expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ kind: 'delete', eventId: 'delete-me', etag: 'v1', confirmed: true }));
  expect(screen.getByText('Deleting event…')).toBeTruthy();
  mockGoogle.operation = { clientRequestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', state: 'done', deletedId: 'delete-me' };
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(screen.queryByText('Deleting event…')).toBeNull(); expect(screen.queryByText('Delete event?')).toBeNull();
});
it('keeps delete unavailable for unsupported event types', async () => {
  mockGoogle.events = [{ id: 'series', title: 'Series', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: false, etag: 'v1' }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Series, 09:00, View details' }));
  expect(screen.queryByRole('button', { name: 'Delete event' })).toBeNull();
});
it('keeps each day event independently openable and the create action separate', async () => {
  const date = new Date().toLocaleDateString('en-CA');
  mockGoogle.events = [
    { id: 'morning', title: 'Họp nhóm', date, start: '09:00', end: '10:00', editable: true },
    { id: 'afternoon', title: 'Đọc tài liệu', date, start: '14:00', end: '15:00', editable: true },
    { id: 'other-day', title: 'Another day', date: '2099-01-01', start: '09:00', end: '10:00' },
  ];
  await show();
  expect(screen.getByRole('button', { name: 'Họp nhóm, 09:00, View details' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đọc tài liệu, 14:00, View details' })).toBeTruthy();
  expect(screen.queryByText('Another day')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Họp nhóm, 09:00, View details' }));
  expect(screen.getByRole('header', { name: 'Họp nhóm' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByLabelText('Title')).toBeTruthy(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('keeps the create dialog blocked with saving feedback until the provider finishes', async () => {
  mockGoogle.submit.mockImplementationOnce(() => new Promise(() => {}));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Họp nhóm tiếng Việt');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(screen.getByText('Saving to Google Calendar…')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByText('Saving to Google Calendar…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(mockGoogle.submit).toHaveBeenCalledTimes(1);
});
it('unlocks a long wait safely without enabling another create', async () => {
  jest.useFakeTimers(); Object.defineProperty(Native.AppState, 'currentState', { configurable: true, value: 'active' });
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Họp nhóm');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
  expect(screen.getByText('Still waiting for confirmation. Closing does not cancel the request. Do not create it again.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirm and create' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText('Create event')).toBeNull(); expect(mockGoogle.submit).toHaveBeenCalledTimes(1);
});
it('closes the saving dialog only for its matching confirmed provider event', async () => {
  const view = await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  const title = 'Ho\u0323p nho\u0301m tiếng Việt';
  await fireEvent.changeText(screen.getByLabelText('Title'), title);
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title }));
  mockGoogle.operation = { clientRequestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', state: 'done', event: { id: 'confirmed' } };
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(screen.queryByText('Saving to Google Calendar…')).toBeNull();
  expect(screen.queryByText('Create event')).toBeNull();
});
it('uses a settings heading with provider identity instead of the email as a large title', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  expect(screen.getByRole('header', { name: 'Calendar settings' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: 'calendar-owner@example.com' })).toBeNull();
  expect(screen.getByText('Google Calendar')).toBeTruthy();
  expect(screen.getByText('Selected calendar: My Google')).toBeTruthy();
  expect(screen.getByText('Waiting for first update')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Change calendar' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
});
it('shows a concise retry for transient sync failure without hiding cached events', async () => {
  mockGoogle.readError = 'CALENDAR_UNAVAILABLE';
  mockGoogle.events = [{ id: 'synthetic', title: 'Retained task', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00' }];
  await show();
  expect(screen.getByText('Could not update calendar')).toBeTruthy();
  expect(screen.getByText('Retained task')).toBeTruthy();
  expect(screen.queryByText('Could not complete the request. Check your connection and try again.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' })); expect(mockGoogle.refresh).toHaveBeenCalledTimes(1);
});
it('shows reconnect recovery without automatically starting OAuth', async () => {
  mockGoogle.status.status = 'reconnect_required';
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Reconnect' }));
  expect(screen.getByRole('button', { name: 'Connect Google Calendar' })).toBeTruthy();
  expect(mockGoogle.connect).not.toHaveBeenCalled();
});
it('honors worker quota retryAt and enables retry only after the cooldown', async () => {
  jest.useFakeTimers();
  mockGoogle.status = { ...mockGoogle.status, status: 'quota_paused', error: 'RATE_LIMITED', retryAt: new Date(Date.now() + 65000).toISOString() };
  await show(); expect(screen.getByText('Sync temporarily paused')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' })); expect(mockGoogle.refresh).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(65000); });
  expect(screen.getByRole('button', { name: 'Try again' })).not.toBeDisabled();
});
it('does not invent a quota reset or advertise a retry when none is known', async () => {
  mockGoogle.status = { ...mockGoogle.status, status: 'quota_paused', error: 'QUOTA_PAUSED', retryAt: null };
  await show(); expect(screen.getByText('Waiting for the service limit to reset.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  expect(screen.getByText('Sync paused')).toBeTruthy();
});
it('keeps Vietnamese date and management actions accessible with large font and dark theme', async () => {
  mockLanguage = 'vi';
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 1.7 });
  await show(true);
  expect(screen.getByRole('button', { name: 'Chọn ngày để xem lịch' })).toHaveProp('accessibilityHint', 'Mở lịch để chọn ngày, tháng và năm');
  await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  expect(screen.getByRole('header', { name: 'Quản lý lịch' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đổi lịch' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Ngắt liên kết' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đóng' })).toBeTruthy();
});
it('opens Add choices without a header plus', async () => {
  mockGoogle.status = { ...mockGoogle.status, status: 'disconnected', calendarId: null };
  await show(); expect(screen.queryByRole('button', { name: 'Create event' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Add' }));
  expect(screen.queryByRole('button', { name: 'Create task' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Device calendar' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Google Calendar' })).toBeTruthy();
});
it('opens date selection from the month/year navigation control', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Jump to date' }));
  expect(screen.getByText('Choose date')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); expect(screen.queryByText('Choose date')).toBeNull();
});
it('returns to the current day after navigating to a different week', async () => {
  await show();
  const currentDay = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  await fireEvent.press(screen.getByRole('button', { name: 'Next week' }));
  expect(screen.queryByRole('button', { name: currentDay })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Today' }));
  expect(screen.getByRole('button', { name: currentDay })).toHaveProp('accessibilityState', { selected: true });
});
it('creates a Google task only after confirmation, without device write', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Discuss project'); expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 'google-1', confirmed: true, title: 'Discuss project' })); expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('creates a device task only in the selected Android calendar', async () => {
  mockInitialSource = 'device';
  mockDevice.binding = { id: '42', name: 'Phone calendar', timezone: 'UTC', writable: true };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Local task'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.submit).toHaveBeenCalledWith(expect.objectContaining({ calendarId: '42', confirmed: true })); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('offers confirmed Google disconnect without selected calendar', async () => {
  mockGoogle.status.calendarId = null;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  expect(screen.queryByRole('button', { name: 'Connect Google Calendar' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' })); expect(mockGoogle.disconnect).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm disconnect' })); expect(mockGoogle.disconnect).toHaveBeenCalledTimes(1); expect(mockDevice.disconnect).not.toHaveBeenCalled();
});
it('disconnects Google independently from the active device source', async () => {
  mockInitialSource = 'device';
  mockDevice.binding = { id: '42', name: 'Phone calendar', timezone: 'UTC', writable: true };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect from Lens' })); await fireEvent.press(screen.getByRole('button', { name: 'Confirm disconnect' }));
  expect(mockGoogle.disconnect).toHaveBeenCalledTimes(1); expect(mockDevice.disconnect).not.toHaveBeenCalled();
});
it('keeps read-only device source viewable but disables create', async () => {
  mockInitialSource = 'device';
  mockDevice.binding = { id: '42', name: 'Read-only calendar', timezone: 'UTC', writable: false };
  await show(); expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
});
it('shows only the full-width connected source button, with concise day text', async () => {
  await show(); expect(screen.getByRole('button', { name: 'calendar-owner@example.com' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add' })).toBeNull(); expect(screen.queryByText('Calendar source')).toBeNull();
  expect(screen.queryByText('Google Calendar · checks for changes automatically')).toBeNull();
  expect(screen.queryByText('No cached events for this day')).toBeNull(); expect(screen.getByText('No events loaded')).toBeTruthy();
});
it('does not switch source on choosing a calendar until confirmed', async () => {
  mockDevice.options = [{ id: '42', name: 'Phone calendar', timezone: 'UTC', writable: true }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Phone calendar' })); expect(mockDevice.select).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); expect(mockDevice.select).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Phone calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm' })); expect(mockDevice.select).toHaveBeenCalledTimes(1); expect(mockGoogle.select).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Device calendar' })).toBeTruthy();
});
it('cancels disconnect without touching either provider', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' })); await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(mockGoogle.disconnect).not.toHaveBeenCalled(); expect(mockDevice.disconnect).not.toHaveBeenCalled();
});
