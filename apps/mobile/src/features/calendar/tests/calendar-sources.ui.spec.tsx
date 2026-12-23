import React from 'react';
import * as Native from 'react-native';
import { act, render, screen, fireEvent, within } from '@testing-library/react-native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider } from 'react-native-paper';
import { CalendarRecoveryNotice } from '../components/CalendarRecoveryNotice';
import { CalendarScreen } from '../screens/CalendarScreen';
import { DeviceCalendarSelection } from '../components/DeviceCalendarSelection';
import { CreateDestinations } from '../components/CreateDestinations';
import { accountKey } from '../model/device-selection';
import { calendarRange, shiftDate } from '../model/calendar-model';
import { deviceCalendar } from '../services/device-calendar';
jest.mock('../hooks/useCalendar', () => ({ useCalendar: () => mockGoogle }));
jest.mock('../hooks/useDeviceCalendar', () => ({ useDeviceCalendar: () => mockDevice }));
jest.mock('../hooks/useCalendarSource', () => ({ useCalendarSource: () => {
  const [source, update] = require('react').useState(mockInitialSource);
  return { source, sourceReady: true, sourceError: null, setSource: async (next: string) => { update(next); return true; } };
} }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: mockLanguage, effectiveTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone, t: (en: string, vi: string) => mockLanguage === 'vi' ? vi : en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('lucide-react-native/icons/search', () => () => null);
jest.mock('../components/GoogleCalendarIcon', () => ({ GoogleCalendarIcon: () => null }));
jest.mock('../../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => mockFeedback, FeedbackNotice: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad' }));
let mockInitialSource = 'google';
let mockLanguage = 'en';
const mockFeedback = { show: jest.fn() };
const mockGoogle: any = { status: { status: 'connected', calendarId: 'google-1', calendarName: 'My Google', accountEmail: 'calendar-owner@example.com', timezone: 'UTC', generation: 2 }, events: [], options: [], page: null,
  busy: false, error: null, readError: null, actionError: null, operation: null, connect: jest.fn(), refresh: jest.fn(), inspect: jest.fn(), showCalendars: jest.fn(), select: jest.fn(), moreCalendars: jest.fn(), disconnect: jest.fn(), submit: jest.fn(), retryOperation: jest.fn() };
const mockDevice: any = { binding: null, options: [], events: [], busy: false, error: null, updatedAt: null, restored: true,
  refresh: jest.fn(), showCalendars: jest.fn(), select: jest.fn(), disconnect: jest.fn(), submit: jest.fn() };
const show = (dark = false) => render(<PaperProvider theme={dark ? MD3DarkTheme : undefined} settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
const part2Date = () => new Date().toLocaleDateString('en-CA');
const part2Event = (id: string, change: any = {}) => ({ id, title: `Part2 event ${id}`, date: part2Date(), endDate: part2Date(), start: '09:00', end: '11:00', allDay: false, location: '', note: '', editable: true, etag: 'v1', ...change });
it('Part2 searches the selected day and opens details without submitting', async () => {
  mockGoogle.events = [part2Event('search', { title: 'Đặt lịch họp' }), part2Event('other-day', { title: 'Đặt lịch ngày khác', date: shiftDate(part2Date(), 1), endDate: shiftDate(part2Date(), 1) })];
  const dismiss = jest.spyOn(Native.Keyboard, 'dismiss');
  await show(); await fireEvent.changeText(screen.getByLabelText('Search event titles'), 'dat lich');
  expect(screen.queryByRole('button', { name: /Đặt lịch ngày khác.*View details/ })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /Đặt lịch họp.*View details/ }));
  expect(dismiss).toHaveBeenCalled(); expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1);
  await fireEvent.press(within(screen.getByLabelText('Calendar dialog')).getByRole('button', { name: 'Close' }));
  expect(screen.getByLabelText('Search event titles')).toHaveDisplayValue('dat lich');
  await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.getByLabelText('Search event titles')).toHaveDisplayValue('');
  expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockGoogle.refresh).not.toHaveBeenCalled();
});
it('Part2 keeps only the search field without Day or Upcoming actions', async () => {
  await show();
  expect(screen.getByLabelText('Search event titles')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Day' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Upcoming' })).toBeNull();
  expect(screen.getByPlaceholderText('Find in this day')).toBeTruthy();
});
it('Part2 initially renders twenty results and expands only on explicit request', async () => {
  mockGoogle.events = Array.from({ length: 25 }, (_, index) => part2Event(String(index).padStart(2, '0')));
  await show(); await fireEvent.changeText(screen.getByLabelText('Search event titles'), 'Part2');
  expect(screen.getByText('25 loaded results')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /Part2 event.*View details/ })).toHaveLength(20);
  await fireEvent.press(screen.getByRole('button', { name: 'Show more events' }));
  expect(screen.getAllByRole('button', { name: /Part2 event.*View details/ })).toHaveLength(25);
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part2 resets private query on owner change but retains it on refresh and week navigation', async () => {
  const view = await show(); await fireEvent.changeText(screen.getByLabelText('Search event titles'), 'private');
  mockGoogle.events = [part2Event('fresh')];
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(screen.getByLabelText('Search event titles')).toHaveDisplayValue('private');
  await fireEvent.press(screen.getByRole('button', { name: 'Next week' }));
  expect(screen.getByLabelText('Search event titles')).toHaveDisplayValue('private');
  mockGoogle.ownerKey = 'next-owner';
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(screen.getByLabelText('Search event titles')).toHaveDisplayValue('');
});
it('Part2 previews three overlaps inline without adding a popup or blocking confirmation', async () => {
  mockGoogle.events = Array.from({ length: 4 }, (_, index) => part2Event(String(index), { start: '09:30' }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'New meeting');
  const dialog = within(screen.getByLabelText('Calendar dialog'));
  expect(dialog.getByRole('header', { name: '4 overlapping events' })).toBeTruthy();
  expect(dialog.queryByText('Part2 event 3')).toBeNull();
  await fireEvent.press(dialog.getByRole('button', { name: 'See remaining events' }));
  expect(dialog.getByText('Part2 event 3')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Confirm and create' })).not.toBeDisabled();
  expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part2 reports limited coverage for an outside-week prefilled draft', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne];
  mockDevice.readErrors = [{ calendar: accountTwo, code: 'DEVICE_CALENDAR_UNAVAILABLE' }];
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen editorOnly externalReview={{ source: 'document', requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', draft: { title: 'Later', date: shiftDate(calendarRange(part2Date()).endDate, 1), start: '09:00', end: '10:00' } }} /></PaperProvider>);
  expect(screen.getByRole('header', { name: 'Limited calendar check' })).toBeTruthy();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('Part2 has Vietnamese search and empty recovery controls in dark large-font layout', async () => {
  mockLanguage = 'vi'; jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
  await show(true); await fireEvent.changeText(screen.getByLabelText('Tìm theo tên sự kiện'), 'không tồn tại');
  expect(screen.getByText('Không tìm thấy sự kiện trong ngày này')).toBeTruthy();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Xóa tìm kiếm' })[0]);
  expect(screen.getByLabelText('Tìm theo tên sự kiện')).toHaveDisplayValue('');
  expect(screen.queryByRole('button', { name: 'Sắp tới' })).toBeNull(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part2 retains readable native results when another calendar fails and keeps their original identity', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne, accountTwo];
  mockDevice.events = [part2Event('native', { title: 'Đặt lịch local', deviceCalendar: accountTwo, nativeId: '9', editable: false })];
  mockDevice.readErrors = [{ calendar: accountOne, code: 'DEVICE_CALENDAR_UNAVAILABLE' }];
  await show(); await fireEvent.changeText(screen.getByLabelText('Search event titles'), 'dat lich');
  await fireEvent.press(screen.getByRole('button', { name: /Đặt lịch local.*View details/ }));
  const dialog = within(screen.getByLabelText('Calendar dialog'));
  expect(dialog.getByText(/two@example.com/)).toBeTruthy();
  expect(dialog.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(mockDevice.submit).not.toHaveBeenCalled(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part2 excludes the edited event itself while showing a different event at the same time', async () => {
  mockGoogle.events = [part2Event('self'), part2Event('other')];
  await show(); await fireEvent.press(screen.getByRole('button', { name: /Part2 event self.*View details/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  const dialog = within(screen.getByLabelText('Calendar dialog'));
  expect(dialog.getByRole('header', { name: '1 overlapping events' })).toBeTruthy();
  expect(dialog.getByText('Part2 event other')).toBeTruthy();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part2 shows loading instead of an empty result before the scoped snapshot arrives', async () => {
  mockGoogle.discoveryReady = false; mockGoogle.discoveryEvents = [];
  try {
    await show();
    expect(screen.getByText('Loading calendar…')).toBeTruthy();
    expect(screen.queryByText('No events loaded')).toBeNull();
  } finally { delete mockGoogle.discoveryReady; delete mockGoogle.discoveryEvents; }
});
it.each(['Close', 'Cancel', 'Android Back'])('Part1 guards %s in a single dialog and retains the unsent form', async method => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Nháp chưa lưu');
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Set a reminder' }));
  await fireEvent.press(screen.getByRole('button', { name: '30 min before' }));
  if (method === 'Android Back') await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  else await fireEvent.press(screen.getByRole('button', { name: method }));
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeTruthy();
  expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1);
  expect(screen.queryByLabelText('Title')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Nháp chưa lưu');
  expect(screen.getByRole('checkbox', { name: 'Set a reminder', checked: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: '30 min before', selected: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Discard changes' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('Part1 closes pristine and reverted forms without treating default color loading as an edit', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Temporary');
  await fireEvent.changeText(screen.getByLabelText('Title'), '');
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('Part1 closes child pickers first and treats Back on confirmation as keep editing', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Retained through child');
  await fireEvent.press(screen.getByRole('button', { name: 'Choose start date' }));
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Retained through child');
  expect(screen.queryByRole('header', { name: 'Discard changes?' })).toBeNull();
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByRole('button', { name: 'Keep editing' })).toBeTruthy();
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Retained through child');
  expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1);
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part1 asks to discard a prefilled proposal before leaving the editor', async () => {
  const onEditorClose = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen editorOnly onEditorClose={onEditorClose}
    externalReview={{ source: 'document', requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', draft: { title: 'Prefilled', date: '2026-12-18', start: '09:00', end: '10:00' } }} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(onEditorClose).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Discard changes' }));
  expect(onEditorClose).toHaveBeenCalledTimes(1); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part1 shows the actual Google destination and concise Vietnamese sections at large font', async () => {
  mockLanguage = 'vi';
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Tạo công việc' }));
  expect(screen.getByText('My Google')).toBeTruthy();
  expect(within(screen.getByLabelText('Hộp thoại lịch')).getByText('calendar-owner@example.com')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Ngày và giờ' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Nhắc và lặp lại' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Xác nhận tạo lịch' })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Tiêu đề'), 'Nội dung có dấu');
  await fireEvent.press(screen.getByRole('button', { name: 'Hủy' }));
  expect(screen.getByRole('button', { name: 'Tiếp tục sửa' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Bỏ thay đổi' })).toBeTruthy();
});
it.each(['owner', 'calendar'])('Part1 invalidates the dirty editor when its %s identity changes', async kind => {
  const view = await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Old private draft');
  if (kind === 'owner') mockGoogle.ownerKey = 'next-owner';
  else mockGoogle.status = { ...mockGoogle.status, calendarId: 'replacement', generation: 3 };
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(screen.queryByLabelText('Title')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Discard changes' })).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part1 distinguishes native metadata refresh from an explicit destination change', async () => {
  mockInitialSource = 'device'; mockDevice.binding = { ...accountOne, accountName: undefined, accountType: undefined };
  mockDevice.showCalendars.mockResolvedValue([accountOne, accountTwo]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeTruthy();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('Part1 shows a matching calendar name and account only once', async () => {
  mockGoogle.status.calendarName = mockGoogle.status.accountEmail;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(within(screen.getByLabelText('Calendar dialog')).getAllByText('calendar-owner@example.com')).toHaveLength(1);
});
it('Part1 retains the local form and selected reminder after returning from reminder settings', async () => {
  const local = { ...accountOne, localOnly: true, accountType: 'LOCAL' };
  mockInitialSource = 'device'; mockDevice.binding = local; mockDevice.bindings = [local]; mockDevice.options = [local];
  const appState = jest.spyOn(Native.AppState, 'addEventListener');
  jest.spyOn(deviceCalendar, 'reminderAccess').mockResolvedValue(false);
  jest.spyOn(deviceCalendar, 'requestReminderAccess').mockResolvedValue(undefined);
  jest.spyOn(deviceCalendar, 'reconcileReminders').mockResolvedValue(undefined);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Reminder settings draft');
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Set a reminder' }));
  await fireEvent.press(screen.getByRole('button', { name: '30 min before' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Reminder settings' }));
  await act(async () => { for (const [event, listener] of appState.mock.calls) if (event === 'change') listener('active'); });
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Reminder settings draft');
  expect(screen.getByRole('button', { name: '30 min before', selected: true })).toBeTruthy();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('waits for Google connection status before offering to add a calendar', async () => {
  const status = mockGoogle.status;
  try {
    mockGoogle.status = null;
    const view = await show();
    expect(screen.getByLabelText('Loading calendar')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Choose calendar' })).toBeNull();
    mockGoogle.status = status;
    await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
    expect(screen.getByRole('button', { name: 'Create task' })).toBeTruthy();
  } finally { mockGoogle.status = status; }
});
it('opens a chatbot proposal as editable calendar review without creating an event', async () => {
  const consumed = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={{ version: 2,
    requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', requiresConfirmation: true,
    draft: { title: 'Synthetic proposed meeting', date: '2026-10-23', endDate: '2026-10-23', allDay: false, start: '09:00', end: '10:00' } }} onReviewConsumed={consumed} /></PaperProvider>);
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Synthetic proposed meeting');
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeTruthy(); expect(consumed).toHaveBeenCalled();
  expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('requires a calendar connection before consuming an external document draft', async () => {
  const previous = mockGoogle.status, consumed = jest.fn();
  const review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Preserved pending draft', date: '2026-12-02', endDate: '2026-12-02', start: '09:00', end: '10:00' } };
  try {
    mockGoogle.status = { status: 'disconnected', configured: true };
    const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>;
    const view = await render(tree());
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(within(screen.getByLabelText('Calendar dialog')).getByText('Choose calendar')).toBeTruthy();
    expect(consumed).not.toHaveBeenCalled();
    expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockDevice.submit).not.toHaveBeenCalled();
    mockGoogle.status = previous;
    await view.rerender(tree());
    expect(screen.getByLabelText('Title')).toHaveDisplayValue('Preserved pending draft');
    expect(consumed).toHaveBeenCalledTimes(1);
  } finally { mockGoogle.status = previous; }
});
it('keeps a cancelled connection draft recoverable without reopening the dialog', async () => {
  mockGoogle.status = { status: 'disconnected', configured: true };
  const consumed = jest.fn(), review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Recover after cancel', date: '', start: '', end: '' } };
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>);
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  expect(screen.queryByLabelText('Title')).toBeNull();
  expect(consumed).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue calendar draft' }));
  expect(within(screen.getByLabelText('Calendar dialog')).getByText('Choose calendar')).toBeTruthy();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('waits for restoration and does not discard a draft when the initial owner becomes available', async () => {
  mockGoogle.status = null; mockGoogle.ownerKey = undefined;
  const consumed = jest.fn(), review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Restored owner draft', date: '', start: '', end: '' } };
  const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>;
  const view = await render(tree());
  expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
  mockGoogle.ownerKey = 'owner'; mockGoogle.status = { status: 'connected', calendarId: 'google-1', generation: 2 };
  await view.rerender(tree());
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Restored owner draft');
  expect(consumed).toHaveBeenCalledTimes(1);
});
it('drops the old owner pending draft when the signed in owner changes', async () => {
  mockGoogle.status = { status: 'disconnected', configured: true };
  const consumed = jest.fn(), review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Old owner draft', date: '', start: '', end: '' } };
  const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>;
  const view = await render(tree());
  mockGoogle.ownerKey = 'different-owner'; mockGoogle.status = { status: 'connected', calendarId: 'other-calendar', generation: 3 };
  await view.rerender(tree());
  expect(screen.queryByLabelText('Title')).toBeNull();
  expect(consumed).toHaveBeenCalledTimes(1);
  expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('waits for device restoration and leaves an empty device source pending', async () => {
  mockInitialSource = 'device'; mockDevice.restored = false;
  const consumed = jest.fn(), review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Device pending', date: '', start: '', end: '' } };
  const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>;
  try {
    const view = await render(tree());
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
    mockDevice.restored = true; await view.rerender(tree());
    expect(within(screen.getByLabelText('Calendar dialog')).getByText('Choose calendar')).toBeTruthy();
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
  } finally { mockDevice.restored = true; }
});
it('does not consume a device draft from a remembered link without a writable calendar', async () => {
  mockInitialSource = 'device'; mockDevice.linked = true; mockDevice.bindings = [];
  const consumed = jest.fn(), review = { source: 'document' as const, requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Remembered link draft', date: '', start: '', end: '' } };
  const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={review} onReviewConsumed={consumed} /></PaperProvider>;
  try {
    const view = await render(tree());
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
    expect(within(screen.getByLabelText('Calendar dialog')).getByText('Choose calendar')).toBeTruthy();
    mockDevice.bindings = [{ id: 'writable', identity: 'qa-source', name: 'QA', writable: false }];
    await view.rerender(tree());
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
    mockDevice.bindings = [{ ...mockDevice.bindings[0], writable: true }];
    await view.rerender(tree());
    expect(screen.getByLabelText('Title')).toHaveDisplayValue('Remembered link draft');
    expect(consumed).toHaveBeenCalledTimes(1); expect(mockDevice.submit).not.toHaveBeenCalled();
  } finally { delete mockDevice.linked; delete mockDevice.bindings; }
});
it('closes an editor-only pending draft without opening an unusable device form', async () => {
  mockInitialSource = 'device'; mockDevice.linked = true; mockDevice.error = 'DEVICE_CALENDAR_PERMISSION_REQUIRED';
  mockDevice.bindings = [{ id: 'cached', identity: 'qa-source', name: 'QA', writable: true }];
  const closed = jest.fn(), consumed = jest.fn();
  try {
    await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen editorOnly onEditorClose={closed}
      onReviewConsumed={consumed} externalReview={{ source: 'document', requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
        draft: { title: 'Permission revoked draft', date: '', start: '', end: '' } }} /></PaperProvider>);
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(consumed).not.toHaveBeenCalled();
    await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
    expect(screen.queryByLabelText('Title')).toBeNull(); expect(closed).toHaveBeenCalledTimes(1);
    expect(mockDevice.submit).not.toHaveBeenCalled();
  } finally { delete mockDevice.linked; delete mockDevice.bindings; mockDevice.error = null; }
});
it('uses the Calendar pickers for a document draft with missing dates', async () => {
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={{
    source: 'document', requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
    draft: { title: 'Draft from document', date: '', endDate: '', allDay: false, start: '09:00', end: '10:00' },
  }} /></PaperProvider>);
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Draft from document');
  await fireEvent.press(screen.getByRole('button', { name: 'Choose start date' }));
  expect(screen.getByText('Choose date')).toBeTruthy();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
  expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('keeps returning-account decisions compact with X instead of duplicate email, settings and footer Close', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  const dialog = within(screen.getByLabelText('Calendar dialog'));
  expect(dialog.queryByText('calendar-owner@example.com')).toBeNull();
  expect(dialog.queryByRole('button', { name: 'Manage Google connection' })).toBeNull();
  expect(dialog.queryByRole('button', { name: 'Close' })).toBeNull();
  await fireEvent.press(dialog.getByRole('button', { name: 'Close account choice' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull(); expect(mockGoogle.connect).not.toHaveBeenCalled();
});
it('does not show a persistent Refresh available at sentence when actually throttled', async () => {
  mockGoogle.refreshBlocked = true; mockGoogle.status.retryAt = new Date(Date.now() + 60000).toISOString();
  await show(); expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
  expect(screen.queryByText(/Refresh available at/)).toBeNull();
});
it('shows actual quota as a compact notice once and leaves Refresh enabled when budget is available', async () => {
  mockGoogle.refreshBlocked = false; mockGoogle.status.manualRefresh = { blocked: false, reason: null, retryAt: null };
  const view = await show(); expect(screen.getByRole('button', { name: 'Refresh calendar' })).not.toBeDisabled(); expect(mockFeedback.show).not.toHaveBeenCalled();
  mockGoogle.refreshBlocked = true; mockGoogle.status.manualRefresh = { blocked: true, reason: 'budget', retryAt: new Date(Date.now() + 30000).toISOString() };
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(mockFeedback.show).toHaveBeenCalledTimes(1); expect(mockFeedback.show).toHaveBeenCalledWith(expect.stringContaining('Refresh limit reached'), 'info');
  expect(screen.queryByText(/Refresh available at/)).toBeNull();
});
it('uses a plain device choice and offers returning Google account actions', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' }));
  expect(within(screen.getByLabelText('Calendar dialog')).getByRole('button', { name: 'Device calendar' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  expect(screen.getByRole('button', { name: 'Continue with calendar-owner@example.com' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Use another account' })).toBeTruthy();
  expect(mockGoogle.connect).not.toHaveBeenCalled();
});
it('starts first Google authorization directly without a second Connect action', async () => {
  mockGoogle.status = { status: 'disconnected', configured: true };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Choose calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  expect(mockGoogle.connect).toHaveBeenCalledTimes(1);
  expect(mockGoogle.connect).toHaveBeenCalledWith();
});
it('announces a confirmed disconnect using the shared profile feedback only after completion', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' }));
  expect(mockFeedback.show).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm disconnect' }));
  expect(mockFeedback.show).toHaveBeenCalledWith('Calendar disconnected.');
});
it('trims normal multi-account helper prose without changing checked create targets', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne, accountTwo];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  expect(screen.queryByText('One independent copy per account. Edit or delete each copy separately.')).toBeNull();
  expect(screen.queryByText(/The same local time is used/)).toBeNull();
  expect(screen.getByText('2 accounts selected')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Both sources');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'Both sources' }), [accountOne, accountTwo]);
});
it('continues the existing Google selection without another grant and announces confirmed source activation', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue with calendar-owner@example.com' }));
  expect(mockGoogle.continueConnection).toHaveBeenCalledTimes(1); expect(mockGoogle.connect).not.toHaveBeenCalled();
  expect(mockGoogle.select).not.toHaveBeenCalled(); expect(mockFeedback.show).toHaveBeenCalledWith('Calendar connected.');
});
it('keeps the old source and does not toast success when another Google account is cancelled', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Use another account' }));
  expect(mockGoogle.connect).toHaveBeenCalledWith(); expect(mockGoogle.disconnect).not.toHaveBeenCalled(); expect(mockFeedback.show).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Continue with calendar-owner@example.com' })).toBeTruthy();
  expect(mockGoogle.status.calendarId).toBe('google-1');
});
it('renews an expired known Google account explicitly instead of silently reusing permission', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockGoogle.status.status = 'permission_required';
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Continue with calendar-owner@example.com' }));
  expect(mockGoogle.connect).toHaveBeenCalledWith('calendar-owner@example.com'); expect(mockGoogle.continueConnection).not.toHaveBeenCalled(); expect(mockFeedback.show).not.toHaveBeenCalled();
});
it('blocks repeated first-connection taps and reports only the actual primary connection result', async () => {
  mockGoogle.status = { status: 'disconnected', configured: true };
  let done!: (value: any) => void; mockGoogle.connect.mockImplementation(() => new Promise(resolve => { done = resolve; }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Choose calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Google Calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Connect Google Calendar' }));
  expect(mockGoogle.connect).toHaveBeenCalledTimes(1); expect(mockFeedback.show).not.toHaveBeenCalled();
  await act(async () => { mockGoogle.status = { status: 'connected', accountEmail: 'new@example.com', calendarId: 'primary', generation: 3 }; done(mockGoogle.status); });
  expect(mockFeedback.show).toHaveBeenCalledTimes(1); expect(mockFeedback.show).toHaveBeenCalledWith('Calendar connected.');
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('announces pending Google creation once only on its matching done result, not from restored operations', async () => {
  const view = await show(); expect(mockFeedback.show).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Create task' })); await fireEvent.changeText(screen.getByLabelText('Title'), 'Confirmed only');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' })); expect(mockFeedback.show).not.toHaveBeenCalled();
  mockGoogle.operation = { clientRequestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad', state: 'done', event: { id: 'saved' } };
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  await view.rerender(<PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>);
  expect(mockFeedback.show).toHaveBeenCalledTimes(1); expect(mockFeedback.show).toHaveBeenCalledWith('Created · My Google');
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it.each([true, false])('reports multi-account creation honestly when all copies succeeded=%s', async all => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne, accountTwo];
  mockDevice.createCopies.mockImplementation(async (draft: any) => (mockDevice.createBatch = { id: 'batch', children: [accountOne, accountTwo].map((calendar, index) => ({ calendar, state: index && !all ? 'unknown' : 'done', input: { ...draft, clientRequestId: String(index) } })) }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' })); await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Copies'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  if (all) {
    expect(mockFeedback.show.mock.calls).toEqual([['Created in 2 calendars']]); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  } else {
    expect(mockFeedback.show).not.toHaveBeenCalled(); expect(screen.getByRole('header', { name: "Some calendars weren't saved" })).toBeTruthy();
    expect(screen.queryByText('Copies')).toBeNull(); expect(screen.queryByText(/1\/2/)).toBeNull();
  }
});
it('localizes confirmed feedback and does not announce an unsuccessful disconnect', async () => {
  mockLanguage = 'vi'; mockGoogle.disconnect.mockResolvedValueOnce(false);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Ngắt liên kết' })); await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận ngắt' }));
  expect(mockFeedback.show).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận ngắt' })); expect(mockFeedback.show).toHaveBeenCalledWith('Đã ngắt liên kết lịch.');
});
it('shows one palette heading above the retained form', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.getByText('Choose event color')).toBeTruthy();
  expect(screen.queryByText('Event color')).toBeNull();
  expect(screen.getByRole('button', { name: 'Close event colors' })).toBeTruthy();
});
it('summarizes native management as unique emails without child calendars or update timestamps', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne;
  mockDevice.updatedAt = '2026-10-18T11:00:00Z';
  mockDevice.bindings = [accountOne, { ...accountOne, id: '44', name: 'Holidays', writable: false }, accountTwo, { ...accountTwo, id: '45', name: 'Other holidays', writable: false }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  expect(screen.getAllByText('one@example.com')).toHaveLength(1);
  expect(screen.getAllByText('two@example.com')).toHaveLength(1);
  expect(screen.queryByText(/Holidays|Other holidays|Updated|read only|Waiting for first update/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Change calendar' })).toBeTruthy();
  expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('keeps the draft mounted beneath its color overlay and closes only the overlay on back', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Retained underneath');
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.getByLabelText('Title', { includeHiddenElements: true })).toHaveProp('value', 'Retained underneath');
  expect(screen.getByRole('button', { name: 'Close event colors' })).toBeTruthy();
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByLabelText('Title')).toHaveProp('value', 'Retained underneath');
});
it('keeps Vietnamese multi-account controls and a single localized palette heading without normal helper prose', async () => {
  mockLanguage = 'vi'; mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne, accountTwo];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Tạo công việc' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu vào lịch' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Tạo trong tài khoản two@example.com' }));
  expect(screen.getByText('Đã chọn 2 tài khoản')).toBeTruthy();
  expect(screen.queryByText(/Mỗi tài khoản nhận|Cùng giờ đã nhập/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Màu sự kiện' }));
  expect(screen.getAllByRole('header', { name: 'Chọn màu sự kiện' })).toHaveLength(1);
  expect(screen.queryByText('Màu sự kiện')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: 'Màu Blue' }));
  expect(screen.getByRole('button', { name: 'Xác nhận tạo lịch' })).toBeTruthy();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('retains actual missing-destination and unavailable-source validation after helper removal', async () => {
  const unavailable = { ...accountTwo, id: '999' }, onChange = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><CreateDestinations options={[accountOne, accountTwo]} selected={{ [accountKey(accountOne)]: null, [accountKey(accountTwo)]: unavailable }} disabled={false} onChange={onChange} /></PaperProvider>);
  expect(screen.getByText('Choose one calendar for every checked account.')).toBeTruthy();
  expect(screen.getByText('A selected calendar is no longer available for writing.')).toBeTruthy();
  expect(screen.queryByText(/One independent copy|The same local time/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Remove unavailable selections' }));
  expect(onChange).toHaveBeenCalledWith({ [accountKey(accountOne)]: null });
});
it('keeps only watched emails in management and deduplicates case/whitespace without hiding real errors', async () => {
  const longMail = 'a-long-native-account-address-for-small-screen-testing@example.com';
  const first = { ...accountOne, accountName: longMail };
  mockInitialSource = 'device'; mockDevice.binding = first;
  mockDevice.bindings = [first, { ...first, id: '99', accountName: ` ${longMail.toUpperCase()} `, writable: false }];
  mockDevice.options = [...mockDevice.bindings, accountTwo]; mockDevice.error = 'DEVICE_CALENDAR_PERMISSION_REQUIRED';
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  expect(screen.getAllByText(longMail)).toHaveLength(1);
  expect(screen.queryByText('two@example.com')).toBeNull();
  expect(screen.queryByText(/Work|read only|Updated/)).toBeNull();
  expect(screen.getAllByText('Allow Calendar access in Android settings, then try again.').length).toBeGreaterThan(0);
  expect(mockDevice.submit).not.toHaveBeenCalled(); expect(mockDevice.saveSelection).not.toHaveBeenCalled();
});
it.each(['en', 'vi'])('uses honest compact local/unknown account fallbacks without child names in %s', async language => {
  mockLanguage = language; mockInitialSource = 'device';
  const local = { ...accountOne, localOnly: true, accountName: 'LOCAL', name: 'Private local title' };
  const unknown = { ...accountTwo, accountName: undefined, name: 'Private unknown title' };
  mockDevice.binding = local; mockDevice.bindings = [local, { ...local, id: '46' }, unknown];
  await show(); await fireEvent.press(screen.getByRole('button', { name: language === 'vi' ? 'Lịch trên máy' : 'Device calendar' }));
  expect(screen.getAllByText(language === 'vi' ? 'Chỉ trên máy' : 'Only on this device')).toHaveLength(1);
  expect(screen.getByText(language === 'vi' ? 'Tài khoản khác trên máy' : 'Other device accounts')).toBeTruthy();
  expect(screen.queryByText(/Private local title|Private unknown title|LOCAL/)).toBeNull();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('renders refresh as a compact orange clay button', async () => {
  await show();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toHaveStyle({ borderRadius: 10, backgroundColor: '#A5480D' });
});
it('closes the color overlay by X or outside without losing date/title or sending a write', async () => {
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Unchanged draft');
  for (const name of ['Close event colors', 'Dismiss event colors']) {
    await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
    expect(screen.queryByLabelText('Title')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name }));
    expect(screen.getByLabelText('Title')).toHaveProp('value', 'Unchanged draft');
  }
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('offers all-device mode for future accounts while keeping creation destinations separate', async () => {
  const save = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><DeviceCalendarSelection options={[accountOne, accountTwo, { ...accountTwo, id: '66', visible: false }]} selected={[accountOne]} destination="42" initialViewMode="all" busy={false} onSave={save} /></PaperProvider>);
  expect(screen.queryByLabelText('Show all enabled device calendars')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' }));
  expect(save).toHaveBeenCalledWith([accountOne, accountTwo], '42', 'all');
});
it('discovers the second Android account for creation even when only the first is watched', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne]; mockDevice.binding = accountOne;
  mockDevice.options = [accountOne, accountTwo]; mockDevice.showCalendars.mockResolvedValue([accountOne, accountTwo]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account two@example.com' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Color Blue' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Both calendars');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'Both calendars', colorKey: '#039BE5' }), [accountOne, accountTwo]);
});
it('shows event colors only after choosing a device account', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = null;
  mockDevice.createColors.mockResolvedValue([]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.queryByRole('button', { name: 'Event color' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Choose event color' })).toBeNull();
  expect(screen.queryByText(/No event color to choose/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  expect(screen.getByRole('button', { name: 'Event color' })).toBeTruthy();
  expect(screen.getByText(/No event color to choose/)).toBeTruthy();
});
it('labels the primary refresh button and locks it for the backend cooldown', async () => {
  mockGoogle.status = { ...mockGoogle.status, retryAt: new Date(Date.now() + 60000).toISOString() };
  await show();
  expect(screen.getByText('Refresh')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh calendar' }));
  expect(mockGoogle.refresh).not.toHaveBeenCalled();
});
it('blocks saving when device accounts fail to load without offering an account reload button', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne]; mockDevice.binding = accountOne;
  mockDevice.showCalendars.mockResolvedValueOnce(undefined);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByText(/Could not load device calendars/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Reload accounts' })).toBeNull();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('explains exact alarm access only for an enabled LOCAL reminder and never opens settings automatically', async () => {
  const local = { ...accountOne, localOnly: true, accountType: 'LOCAL' };
  mockInitialSource = 'device'; mockDevice.binding = local; mockDevice.bindings = [local]; mockDevice.options = [local];
  const access = jest.spyOn(deviceCalendar, 'reminderAccess').mockResolvedValue(false);
  const settings = jest.spyOn(deviceCalendar, 'requestReminderAccess').mockResolvedValue(undefined);
  jest.spyOn(deviceCalendar, 'reconcileReminders').mockResolvedValue(undefined);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account Only on this device', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.queryByRole('button', { name: 'Reminder settings' })).toBeNull();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Set a reminder' }));
  await act(async () => {});
  expect(access).toHaveBeenCalled();
  expect(screen.getByText(/Without this access, reminders may arrive late/)).toBeTruthy();
  expect(settings).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Reminder settings' }));
  expect(settings).toHaveBeenCalledTimes(1);
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('keeps device refresh available when only the independent Google source is quota paused', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne;
  mockGoogle.status = { ...mockGoogle.status, status: 'quota_paused', error: 'QUOTA_PAUSED', retryAt: null };
  await show(); expect(screen.getByRole('button', { name: 'Refresh calendar' })).not.toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh calendar' }));
  expect(mockDevice.refresh).toHaveBeenCalledTimes(1); expect(mockGoogle.refresh).not.toHaveBeenCalled();
});
it('reconciles legacy account metadata by calendar identity without selecting a different destination', async () => {
  mockInitialSource = 'device';
  const legacy = { ...accountOne, accountName: undefined, accountType: undefined };
  mockDevice.binding = legacy; mockDevice.bindings = [legacy]; mockDevice.showCalendars.mockResolvedValue([accountOne, accountTwo]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account one@example.com' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Create in account two@example.com' })).not.toBeChecked();
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Legacy exact target'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.anything(), [accountOne]);
});
it('requires explicit removal of an unavailable selected calendar rather than silently writing only remaining copies', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne];
  mockDevice.showCalendars.mockResolvedValue([accountTwo]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  expect(screen.getByText('A selected calendar is no longer available for writing.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Remove unavailable selections' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account two@example.com' })).not.toBeChecked();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('saves the supported light blue by default instead of only showing a blue affordance', async () => {
  mockGoogle.colors = [{ key: 'light-blue', color: '#90CAF9', name: 'Light blue' }, { key: 'red', color: '#D50000', name: 'Red' }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Blue by default');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Blue by default', colorKey: 'light-blue' }));
});
it('removes the calendar default action from the event color picker', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.queryByRole('button', { name: 'Calendar default' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Color Blue' })).toBeTruthy();
});
it('saves a shared source-backed default blue for two checked accounts', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  mockDevice.createColors.mockResolvedValue([{ key: '#90CAF9', color: '#90CAF9', name: 'Light blue' }]);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Two blue copies');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ colorKey: '#90CAF9' }), [accountOne, accountTwo]);
});
it('keeps destination dropdown usable while palette loading and ignores an older target response', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  let first!: (value: any[]) => void, second!: (value: any[]) => void;
  mockDevice.createColors.mockImplementationOnce(() => new Promise(resolve => { first = resolve; })).mockImplementationOnce(() => new Promise(resolve => { second = resolve; }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await act(async () => first([{ key: 'wrong-account-key', color: '#90CAF9', name: 'Old blue' }]));
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  await act(async () => second([{ key: '#039BE5', color: '#039BE5', name: 'Shared blue' }]));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Fresh targets'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ colorKey: '#039BE5' }), [accountOne, accountTwo]);
});
it('waits for palette completion even when the color picker opens before loading finishes', async () => {
  let resolve!: (value: any[]) => void;
  // The screen also requests a background palette before opening the draft.
  mockGoogle.loadColors.mockImplementation(() => new Promise(accept => { resolve = accept; }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.getByText('Loading source colors…')).toBeTruthy();
  await act(async () => resolve([{ key: 'sky', color: '#90CAF9', name: 'Sky' }]));
  expect(screen.getByRole('radio', { name: 'Color Sky' })).toBeChecked();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Waited for blue'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ colorKey: 'sky' }));
});
it('keeps explicit red selection when reopening the picker or changing dates', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' })); await fireEvent.press(screen.getByRole('radio', { name: 'Color Red' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Choose start date' })); await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' })); expect(screen.getByRole('radio', { name: 'Color Red' })).toBeChecked();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Red stays'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ colorKey: '2' }));
});
it.each(['empty', 'red-only', 'error'])('never blocks creation or pretends a blue when the palette is %s', async mode => {
  mockGoogle.colors = mode === 'red-only' ? [{ key: 'bad', color: 'x', name: 'Bad' }, { key: 'red', color: '#D50000', name: 'Red' }] : [];
  if (mode === 'error') mockGoogle.loadColors.mockResolvedValue(undefined); // The real hook records errors and returns no accepted palette.
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'No fake blue');
  if (mode !== 'red-only') expect(screen.getByText(mode === 'error' ? /Could not load colors/ : /No event color to choose/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledTimes(1);
  if (mode === 'red-only') expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ colorKey: 'red' }));
  else expect(mockGoogle.submit.mock.calls[0][0]).not.toHaveProperty('colorKey');
});
it('uses the only color of a local calendar and saves without a color when it has none', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne];
  for (const palette of [[{ key: '#3333FF', color: '#3333FF', name: 'One' }], []]) {
    mockDevice.createCopies.mockClear(); mockDevice.createColors.mockResolvedValue(palette);
    const view = await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Local'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
    expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ colorKey: palette[0]?.key ?? null }), [accountOne]);
    await view.unmount();
  }
});
it('ticks multiple accounts inside the create dropdown and keeps the dialog blocked during fan-out', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  let finish!: () => void; mockDevice.createCopies.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.queryByRole('checkbox', { name: 'Create in account two@example.com' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account one@example.com' })).toBeChecked();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  expect(screen.getByRole('checkbox', { name: 'Create in account two@example.com' })).toBeChecked();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Title'), 'test');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'test', start: '09:00', end: '10:00' }), [accountOne, accountTwo]);
  expect(screen.getByText('Saving copies to selected accounts…')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Calendar dialog'), 'requestClose');
  expect(screen.getByText('Saving copies to selected accounts…')).toBeTruthy();
  await act(async () => finish());
  expect(screen.getByRole('header', { name: "The event wasn't saved" })).toBeTruthy();
});
it('requires a concrete calendar when a checked account has several writable calendars', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, { ...accountOne, id: '99', name: 'Second' }]; mockDevice.binding = null;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account one@example.com' }));
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: 'one@example.com · Second' }));
  expect(screen.getByRole('button', { name: 'Confirm and create' })).not.toBeDisabled();
  expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
it('renders same-title/time copies independently with their account labels', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  const date = new Date().toLocaleDateString('en-CA');
  mockDevice.events = [accountOne, accountTwo].map((deviceCalendar, index) => ({ id: `${deviceCalendar.id}:test`, nativeId: String(index), title: 'test', date, endDate: date, start: '09:00', end: '10:00', editable: true, deviceCalendar }));
  await show(); expect(screen.getAllByRole('button', { name: 'test, 09:00, View details' })).toHaveLength(2);
  expect(screen.getByText('one@example.com · Work')).toBeTruthy(); expect(screen.getByText('two@example.com · Work')).toBeTruthy();
});
it('offers manual recovery with per-email results without dispatching on restore or close', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  mockDevice.createBatch = { children: [accountOne, accountTwo].map((calendar, index) => ({ calendar, state: index ? 'unknown' : 'done', input: { clientRequestId: String(index), title: 'test', date: '2026-10-17', start: '09:00', end: '10:00', timezone: calendar.timezone } })) };
  await show(); expect(mockDevice.createCopies).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Review unfinished creation' }));
  expect(screen.getByText('Saved')).toBeTruthy(); expect(screen.getByText('Not confirmed')).toBeTruthy(); expect(screen.getByText(/This copy will not be sent again/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' })); expect(mockDevice.createCopies).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.queryByLabelText('Title')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Check results' })); expect(mockDevice.createCopies).toHaveBeenCalledWith();
  await fireEvent.press(screen.getByRole('button', { name: 'Finish after reviewing source calendars' }));
  expect(mockDevice.finishCreateBatch).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Back' })); expect(mockDevice.finishCreateBatch).not.toHaveBeenCalled();
});
it('keeps read-only accounts disabled in the create dropdown and handles long account labels', async () => {
  mockInitialSource = 'device';
  const long = { ...accountTwo, accountName: 'a-very-long-account-name-with-many-characters@example.com', writable: false };
  mockDevice.bindings = [accountOne, long]; mockDevice.binding = null;
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  expect(screen.getByRole('checkbox', { name: `Create in account ${long.accountName}` })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled(); expect(mockDevice.createCopies).not.toHaveBeenCalled();
});
beforeEach(() => {
  mockGoogle.refreshBlocked = undefined; mockGoogle.refreshUnknown = false; mockGoogle.connectionPhase = null;
  mockDevice.viewMode = 'filtered'; mockDevice.linked = undefined;
  jest.clearAllMocks(); mockInitialSource = 'google'; mockLanguage = 'en'; mockDevice.binding = null; mockDevice.options = []; mockDevice.error = null; mockGoogle.options = [];
  mockGoogle.error = null; mockGoogle.readError = null; mockGoogle.actionError = null; mockGoogle.events = [];
  mockGoogle.operation = null; mockGoogle.syncing = false; mockGoogle.syncCooldown = false; mockGoogle.refreshing = false; mockGoogle.busy = false; mockDevice.refreshing = false;
  mockGoogle.submit.mockResolvedValue({ state: 'pending' }); mockDevice.submit.mockResolvedValue({ saved: true });
  mockGoogle.status = { status: 'connected', calendarId: 'google-1', calendarName: 'My Google', accountEmail: 'calendar-owner@example.com', timezone: 'UTC', generation: 2 };
  mockGoogle.ownerKey = 'owner'; mockGoogle.refreshReceipt = null;
  mockGoogle.continueConnection = jest.fn().mockImplementation(async () => mockGoogle.status);
  mockGoogle.connect.mockReset().mockResolvedValue(undefined); mockGoogle.inspect.mockResolvedValue(mockGoogle.status);
  mockDevice.refresh.mockResolvedValue(false);
  mockGoogle.select.mockResolvedValue(mockGoogle.status); mockGoogle.disconnect.mockResolvedValue(true);
  mockGoogle.colors = [{ key: '1', color: '#039be5', name: 'Blue' }, { key: '2', color: '#d50000', name: 'Red' }]; mockGoogle.colorError = false; mockGoogle.colorsLoading = false; mockGoogle.loadColors = jest.fn().mockImplementation(async () => mockGoogle.colors); mockGoogle.inspectEvent = jest.fn();
  mockDevice.colors = []; mockDevice.bindings = undefined; mockDevice.readErrors = []; mockDevice.events = []; mockDevice.remove = jest.fn().mockResolvedValue({ saved: true }); mockDevice.loadColors = jest.fn().mockResolvedValue(undefined); mockDevice.inspectEvent = jest.fn();
  mockDevice.batchRestored = true; mockDevice.createBatch = null; mockDevice.createCopies = jest.fn().mockResolvedValue(undefined); mockDevice.createColors = jest.fn().mockResolvedValue([{ key: '#039BE5', color: '#039BE5', name: 'Blue' }]); mockDevice.finishCreateBatch = jest.fn().mockResolvedValue(true);
  mockDevice.saveSelection = jest.fn().mockImplementation(async (items, destinationId) => { mockDevice.bindings = items; mockDevice.binding = items.find((item: any) => item.id === destinationId) || null; return { version: 2, calendars: items, destinationId }; });
  mockDevice.select.mockImplementation(async (item: any) => { mockDevice.binding = item; return item; }); mockDevice.disconnect.mockResolvedValue(true);
  mockDevice.showCalendars.mockImplementation(async () => mockDevice.options.length ? mockDevice.options : mockDevice.bindings || (mockDevice.binding ? [mockDevice.binding] : []));
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
it('shows inline sync feedback without removing the existing day event cards', async () => {
  mockGoogle.refreshing = true;
  mockGoogle.events = [{ id: 'retained', title: 'Retained task', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00' }];
  await show(); expect(screen.getByLabelText('Syncing calendar')).toBeTruthy(); expect(screen.getByText('Retained task')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Refresh calendar' })); expect(mockGoogle.refresh).not.toHaveBeenCalled();
});
it('shows the chosen blue as a visible tint on a device event card instead of the beige surface', async () => {
  mockInitialSource = 'device';
  mockDevice.binding = { id: '42', identity: 'a'.repeat(64), name: 'Phone', timezone: 'UTC', writable: true };
  mockDevice.events = [{ id: 'blue-event', nativeId: '5', title: 'Blue task', date: new Date().toLocaleDateString('en-CA'), endDate: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', color: '#039BE5', colorKey: 'blue' }];
  await show();
  expect(screen.getByRole('button', { name: 'Blue task, 09:00, View details' })).toHaveStyle({ backgroundColor: MD3LightTheme.colors.surface, borderLeftColor: '#039BE5' });
});
it('keeps automatic sync silent and removes the cooldown countdown without hiding events', async () => {
  mockGoogle.syncing = true; mockGoogle.busy = true; mockGoogle.syncCooldown = true;
  mockGoogle.status.retryAt = new Date(Date.now() + 60000).toISOString();
  mockGoogle.events = [{ id: 'retained', title: 'Quiet update', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00' }];
  await show();
  expect(screen.getByText('Quiet update')).toBeTruthy(); expect(screen.queryByLabelText('Syncing calendar')).toBeNull();
  expect(screen.queryByText('Updating events…')).toBeNull(); expect(screen.queryByText(/Refresh available in/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
});
it('closes details using the header icon with no footer Close label', async () => {
  mockGoogle.events = [{ id: 'details', title: 'Header close', date: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: true, etag: 'v1' }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Header close, 09:00, View details' }));
  expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Delete event' })).toBeTruthy();
  expect(screen.queryByText('Close')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' })); expect(screen.queryByRole('header', { name: 'Header close' })).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('Part4 keeps Vietnamese detail actions usable at large font without writing before confirmation', async () => {
  mockLanguage = 'vi';
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 2 });
  mockGoogle.events = [part2Event('large-detail', { title: 'Kiểm thử lịch tiếng Việt có dấu' })];
  await show(true);
  await fireEvent.press(screen.getByRole('button', { name: /Kiểm thử lịch tiếng Việt có dấu, 09:00/ }));
  expect(screen.getByRole('button', { name: 'Chỉnh sửa' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xóa sự kiện' })).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa' }));
  expect(screen.getByLabelText('Tiêu đề')).toHaveDisplayValue('Kiểm thử lịch tiếng Việt có dấu');
  await fireEvent.press(screen.getByRole('button', { name: 'Hủy' }));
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
  expect(screen.getByRole('header', { name: 'Awaiting confirmation' })).toBeTruthy();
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
  expect(screen.getByRole('button', { name: 'Refresh calendar' })).toBeDisabled();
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
it.each([
  ['vi', 'Lịch trên máy', 'Quản lý lịch'],
  ['en', 'Device calendar', 'Calendar settings'],
])('labels the selected device source and management summary in %s', async (language, label, heading) => {
  mockLanguage = language; mockInitialSource = 'device';
  mockDevice.binding = { id: '42', name: 'owner@example.com', timezone: 'UTC', writable: true };
  await show();
  await fireEvent.press(screen.getByRole('button', { name: label }));
  expect(screen.getByRole('header', { name: heading })).toBeTruthy();
  expect(screen.getAllByText(label)).toHaveLength(2);
  expect(mockDevice.select).not.toHaveBeenCalled();
  expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('creates a device task only in the selected Android calendar', async () => {
  mockInitialSource = 'device';
  mockDevice.binding = { id: '42', name: 'Phone calendar', timezone: 'UTC', writable: true };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Local task'); await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'Local task' }), [mockDevice.binding]); expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockDevice.submit).not.toHaveBeenCalled();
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
  await fireEvent.press(screen.getByRole('button', { name: 'Continue with calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' })); await fireEvent.press(screen.getByRole('button', { name: 'Confirm disconnect' }));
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
it('does not switch source on checking a device calendar until saved, and cancels without changing it', async () => {
  mockDevice.options = [{ id: '42', name: 'Phone calendar', timezone: 'UTC', writable: true }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Phone calendar' })); expect(mockDevice.saveSelection).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Close device calendars' })); expect(mockDevice.saveSelection).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' })); await fireEvent.press(screen.getByRole('checkbox', { name: 'Phone calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' })); expect(mockDevice.saveSelection).toHaveBeenCalledWith(mockDevice.options, null); expect(mockGoogle.select).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Device calendar' })).toBeTruthy();
});
it('cancels disconnect without touching either provider', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' })); await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(mockGoogle.disconnect).not.toHaveBeenCalled(); expect(mockDevice.disconnect).not.toHaveBeenCalled();
});
const accountOne = { id: '42', identity: 'a'.repeat(64), name: 'Work', accountName: 'one@example.com', accountType: 'com.google', timezone: 'UTC', writable: true, localOnly: false };
const accountTwo = { ...accountOne, id: '43', identity: 'b'.repeat(64), accountName: 'two@example.com', timezone: 'Asia/Ho_Chi_Minh' };
it('keeps a partially selected account mixed and account toggles draft-only until Save', async () => {
  const personal = { ...accountOne, id: '44', name: 'Personal' }, save = jest.fn(), cancel = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><DeviceCalendarSelection options={[accountOne, personal, accountTwo]} selected={[accountOne]} destination="42" busy={false} onSave={save} /></PaperProvider>);
  expect(screen.queryByRole('checkbox')).toBeNull(); expect(screen.queryByRole('radio')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  const account = () => screen.getByRole('checkbox', { name: 'Select account one@example.com' });
  expect(account()).toBePartiallyChecked();
  await fireEvent.press(account()); expect(account()).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'one@example.com · Personal' })).toBeChecked();
  expect(save).not.toHaveBeenCalled();
  await fireEvent.press(account()); expect(account()).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Save calendars' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select account two@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' })); expect(save).toHaveBeenCalledWith([accountTwo], null);
  expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('keeps linked management actions concise without a duplicate Choose calendar', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  expect(screen.getByRole('button', { name: 'Change calendar' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Choose calendar' })).toBeNull();
});
it('shows only compact device account controls and closes unsaved choices through X', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.options = [accountOne, accountTwo];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' }));
  await fireEvent.press(within(screen.getByLabelText('Calendar dialog')).getByRole('button', { name: 'Device calendar' }));
  expect(screen.getByRole('header', { name: 'Device calendar' })).toBeTruthy();
  expect(screen.getByText('Accounts to show')).toHaveStyle({ fontWeight: '700' });
  for (const name of ['Cancel', 'Close', 'Reload', 'Disconnect', 'Disconnect device calendar', 'Default calendar for new events']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByLabelText('Show all enabled device calendars')).toBeNull();
  expect(screen.queryByText('Choose a calendar already on this device.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select account two@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close device calendars' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  expect(mockDevice.saveSelection).not.toHaveBeenCalled(); expect(mockDevice.disconnect).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' }));
  expect(mockDevice.disconnect).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm disconnect' }));
  expect(mockDevice.disconnect).toHaveBeenCalledTimes(1); expect(mockGoogle.disconnect).not.toHaveBeenCalled();
});
it('keeps failed device selection open for recovery and guards X while saving', async () => {
  mockDevice.options = [accountOne]; let finish!: (value: unknown) => void;
  mockDevice.saveSelection.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select account one@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' }));
  expect(screen.getByRole('button', { name: 'Close device calendars' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Save calendars' })).toBeDisabled();
  await act(async () => finish(false));
  expect(screen.getByRole('button', { name: 'Close device calendars' })).not.toBeDisabled();
  expect(screen.getByRole('header', { name: 'Device calendar' })).toBeTruthy();
  expect(mockFeedback.show).not.toHaveBeenCalledWith('Calendar selected.');
  expect(mockDevice.disconnect).not.toHaveBeenCalled();
});
it('keeps readonly account selection viewable without a default destination control', async () => {
  const readonly = { ...accountOne, writable: false }, save = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><DeviceCalendarSelection options={[readonly]} selected={[readonly]} destination={null} busy={false} onSave={save} /></PaperProvider>);
  expect(screen.queryByRole('button', { name: 'Default calendar for new events' })).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('radio', { name: 'one@example.com · Work' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' })); expect(save).toHaveBeenCalledWith([readonly], null);
});
it.each(['account', 'calendar'])('does not silently reuse an old write destination after explicit %s selection of a replaced calendar ID', async mode => {
  const replacement = { ...accountTwo, id: accountOne.id }, save = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><DeviceCalendarSelection options={[replacement]} selected={[accountOne]} destination={accountOne.id} busy={false} onSave={save} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: mode === 'account' ? 'Select account two@example.com' : 'two@example.com · Work' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' }));
  expect(save).toHaveBeenCalledWith([replacement], null);
});
it('keeps an empty busy dropdown disabled without falsely reporting that a selected calendar disappeared', async () => {
  await render(<PaperProvider settings={{ icon: () => null }}><DeviceCalendarSelection options={[]} selected={[accountOne]} destination="42" busy onSave={jest.fn()} /></PaperProvider>);
  expect(screen.getByRole('button', { name: 'Accounts to show' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Default calendar for new events' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Save calendars' })).toBeDisabled();
  expect(screen.queryByText(/A selected calendar is unavailable/)).toBeNull();
});
it('keeps the account dropdown readable by labels in Vietnamese dark mode at a narrow large-font viewport', async () => {
  mockLanguage = 'vi';
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 1.7 });
  const item = { ...accountOne, accountName: 'long-calendar-account-for-testing@example.com' }, cancel = jest.fn(), save = jest.fn();
  await render(<PaperProvider theme={MD3DarkTheme} settings={{ icon: () => null }}><DeviceCalendarSelection options={[item]} selected={[item]} destination="42" busy={false} onSave={save} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Tài khoản hiển thị' }));
  expect(screen.getByRole('checkbox', { name: `Chọn tài khoản ${item.accountName}` })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Tài khoản hiển thị' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hủy' })).toBeNull(); expect(save).not.toHaveBeenCalled();
});
const repeatingEvent = () => ({ id: 'occurrence', title: 'rr', date: new Date().toLocaleDateString('en-CA'), endDate: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: true, etag: 'v1', recurringEventId: 'master', originalStartTime: 'original', recurrence: { frequency: 'daily', interval: 1 } });
async function openRepeatingDelete() {
  mockGoogle.events = [repeatingEvent()];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'rr, 09:00, View details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Delete event' }));
}
it('gives repeating deletion a close icon, event context and explained scope options without changing the title', async () => {
  await openRepeatingDelete();
  expect(screen.getByRole('header', { name: 'Delete repeating event' })).toBeTruthy();
  expect(screen.getAllByText('rr').length).toBeGreaterThan(0);
  expect(screen.getAllByText(/09:00 – 10:00/).length).toBeGreaterThan(0);
  expect(screen.getByText('Other occurrences stay unchanged.')).toBeTruthy();
  expect(screen.getByText('Delete every occurrence in this series.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('header', { name: 'Delete repeating event' })).toBeNull(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it.each(['instance', 'series'])('requires final confirmation after choosing %s deletion scope', async scope => {
  mockGoogle.inspectEvent.mockResolvedValue({ ...repeatingEvent(), id: 'master', series: true });
  await openRepeatingDelete();
  await fireEvent.press(screen.getByRole('button', { name: scope === 'instance' ? 'Only this event' : 'Entire series' }));
  expect(mockGoogle.submit).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Confirm delete' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('blocks scope controls and X while reading a master, then allows recovery without deleting', async () => {
  let finish!: (event: any) => void;
  mockGoogle.inspectEvent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await openRepeatingDelete();
  await fireEvent.press(screen.getByRole('button', { name: 'Entire series' }));
  expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Only this event' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Entire series' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' })); expect(screen.getByRole('header', { name: 'Delete repeating event' })).toBeTruthy();
  await act(async () => { finish({ ...repeatingEvent(), editable: false }); });
  expect(screen.getByText(/This series cannot be edited safely/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close' })).not.toBeDisabled(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('groups same-name calendars by Gmail and confirms a multi-account view without writing an event', async () => {
  mockDevice.options = [accountOne, accountTwo];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'calendar-owner@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change calendar' })); await fireEvent.press(screen.getByRole('button', { name: 'Device calendar' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Accounts to show' }));
  expect(screen.getByText('one@example.com')).toBeTruthy(); expect(screen.getByText('two@example.com')).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select account one@example.com' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Select account two@example.com' }));
  expect(mockDevice.saveSelection).not.toHaveBeenCalled();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Default calendar for new events' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Save calendars' }));
  expect(mockDevice.saveSelection).toHaveBeenCalledWith([accountOne, accountTwo], null);
  expect(screen.getByRole('button', { name: 'Device calendar' })).toBeTruthy();
  expect(mockDevice.submit).not.toHaveBeenCalled(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('requires a destination for a new event and writes only to the explicit calendar with its timezone', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = null;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Only one destination');
  expect(screen.getByRole('button', { name: 'Confirm and create' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Create in account two@example.com' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockDevice.createCopies).toHaveBeenCalledTimes(1);
  expect(mockDevice.createCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'Only one destination' }), [accountTwo]);
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it.each(['edit', 'delete', 'series'])('keeps %s on the event origin rather than default destination', async action => {
  mockInitialSource = 'device'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  const event = { id: '43:source:event', nativeId: '9', title: 'Other account event', date: new Date().toLocaleDateString('en-CA'), endDate: new Date().toLocaleDateString('en-CA'), start: '09:00', end: '10:00', editable: true, etag: 'v1', deviceCalendar: accountTwo, ...(action === 'series' ? { recurringEventId: '7' } : {}) };
  mockDevice.events = [event]; mockDevice.inspectEvent.mockResolvedValue({ ...event, nativeId: '7', series: true });
  await show(); expect(screen.getByText('two@example.com · Work')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Other account event, 09:00, View details' }));
  if (action === 'delete') {
    await fireEvent.press(screen.getByRole('button', { name: 'Delete event' }));
    expect(screen.getByText(/deleted from Device calendar - two@example.com/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(mockDevice.remove).toHaveBeenCalledWith(expect.objectContaining({ calendarId: '43', deviceIdentity: accountTwo.identity, eventId: '9' }));
  } else {
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    if (action === 'series') {
      await fireEvent.press(screen.getByRole('button', { name: 'Entire series' }));
      expect(mockDevice.inspectEvent).toHaveBeenCalledWith('7', accountTwo);
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm changes' }));
    expect(mockDevice.submit).toHaveBeenCalledWith(expect.objectContaining({ calendarId: '43', deviceIdentity: accountTwo.identity, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, eventId: action === 'series' ? '7' : '9' }));
  }
});
it('keeps multi-account read-only view linked with create disabled and reports partial failure', async () => {
  mockInitialSource = 'device'; mockDevice.bindings = [{ ...accountOne, writable: false }, { ...accountTwo, writable: false }];
  mockDevice.binding = null; mockDevice.readErrors = [{ calendar: accountTwo, code: 'DEVICE_CALENDAR_UNAVAILABLE' }];
  await show(true);
  expect(screen.getByRole('button', { name: 'Device calendar' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
  expect(screen.getByText(/two@example.com · Work:/)).toBeTruthy();
  expect(mockDevice.submit).not.toHaveBeenCalled();
});
it('keeps the device summary concise and retains account/calendar names inside the destination dropdown', async () => {
  mockInitialSource = 'device'; mockLanguage = 'vi';
  mockDevice.bindings = [accountOne, { ...accountOne, id: '44', name: 'Personal' }]; mockDevice.binding = accountOne;
  await show();
  expect(screen.getByRole('button', { name: 'Lịch trên máy' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Lịch trên máy - Work' })).toBeNull();
  expect(screen.getByText('Tạo công việc')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: 'Tạo công việc' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu vào lịch' }));
  expect(screen.getByRole('checkbox', { name: 'Tạo trong tài khoản one@example.com' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'one@example.com · Work' })).toBeChecked();
});
it('toggles all-day without losing remembered times and cancels child controls without writing', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Cả ngày');
  await fireEvent(screen.getByRole('switch', { name: 'All day' }), 'valueChange', true);
  expect(screen.queryByRole('button', { name: 'Choose start time' })).toBeNull(); expect(screen.getByText('Last included day')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Does not repeat' }));
  expect(screen.getByRole('button', { name: 'Collapse options' })).toBeTruthy(); await fireEvent.press(screen.getByRole('button', { name: 'Collapse options' }));
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Cả ngày');
  await fireEvent(screen.getByRole('switch', { name: 'All day' }), 'valueChange', false);
  expect(screen.getByText('09:00')).toBeTruthy(); expect(screen.getByText('10:00')).toBeTruthy(); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('applies a recurrence preset and provider color only after the final event confirmation', async () => {
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Recurring task');
  await fireEvent.press(screen.getByRole('button', { name: 'Does not repeat' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Every day' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Color Blue' }));
  expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Recurring task', recurrence: { frequency: 'daily', interval: 1 }, colorKey: '1', allDay: false }));
});
it('explains an unavailable source palette without pretending to synchronize an arbitrary color', async () => {
  mockGoogle.colors = []; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.getByText('No supported colors are available for these calendars. Select compatible calendars; existing event colors are preserved.')).toBeTruthy();
  expect(screen.queryAllByRole('radio')).toHaveLength(0); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('preserves an existing native raw color and refuses a misleading default reset while allowing palette selection', async () => {
  const date = new Date().toLocaleDateString('en-CA');
  mockInitialSource = 'device'; mockDevice.binding = { id: '42', identity: 'device42', name: 'Phone calendar', timezone: 'UTC', writable: true };
  mockDevice.colors = [{ key: '1', color: '#039be5', name: 'Blue' }];
  mockDevice.events = [{ id: 'colored', nativeId: '90', title: 'Colored native', date, endDate: date, start: '09:00', end: '10:00', color: '#d50000', editable: true, etag: 'v1' }];
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Colored native, 09:00, View details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Event color' }));
  expect(screen.queryByRole('button', { name: 'Calendar default' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Color Blue' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm changes' }));
  expect(mockDevice.submit).toHaveBeenCalledWith(expect.not.objectContaining({ colorKey: expect.anything() }));
});
it('exposes both date halves and a multiline title with an accessible trailing swatch', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getByLabelText('Title')).toHaveProp('multiline', true);
  await fireEvent.changeText(screen.getByLabelText('Title'), 'A long title\nwith a second line');
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('A long title\nwith a second line');
  await fireEvent.press(screen.getByRole('button', { name: 'Choose end date' }));
  expect(screen.getByText('Choose date')).toBeTruthy(); await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Choose start date' })).toBeTruthy();
  expect(screen.queryByText('Event color')).toBeNull(); expect(screen.getByRole('button', { name: 'Event color' })).toBeTruthy();
  expect(screen.queryByText(/Confirm to save to/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Does not repeat' }));
  expect(screen.queryByRole('button', { name: 'Custom…' })).toBeNull();
  expect(screen.queryByText('Repeat every (1–99)')).toBeNull();
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('keeps the compact form and dropdown operable in Vietnamese, dark theme and large font at 320dp', async () => {
  mockLanguage = 'vi';
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 1.7 });
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Tạo công việc' }));
  await fireEvent.changeText(screen.getByLabelText('Tiêu đề'), 'Họp nhóm\nTrao đổi kế hoạch cho tháng tới');
  expect(screen.getByRole('button', { name: 'Chọn ngày bắt đầu' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Chọn ngày kết thúc' })).toBeTruthy();
  expect(screen.getByRole('switch', { name: 'Cả ngày' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Màu sự kiện' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Không lặp lại' }));
  expect(screen.getByRole('button', { name: 'Mỗi tháng vào ngày cuối tháng' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mỗi cuối tuần (thứ Bảy, Chủ nhật)' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tùy chỉnh…' })).toBeNull();
  expect(screen.queryByText(/Xác nhận để lưu vào/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Thu gọn lựa chọn' }));
  expect(screen.getByLabelText('Tiêu đề')).toHaveDisplayValue('Họp nhóm\nTrao đổi kế hoạch cho tháng tới');
  expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it('requires explicit date alignment for an off-pattern weekday or weekend preset and preserves draft on cancel', async () => {
  const weekend = [0, 6].includes(new Date().getDay());
  const option = weekend ? 'Every weekday (Monday–Friday)' : 'Every weekend';
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Aligned only after confirmation');
  await fireEvent.press(screen.getByRole('button', { name: 'Does not repeat' }));
  await fireEvent.press(screen.getByRole('button', { name: option }));
  expect(screen.getByText(/Move the start date/)).toBeTruthy(); expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getAllByRole('button', { name: 'Cancel' })[0]);
  expect(screen.queryByText(/Move the start date/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: option }));
  await fireEvent.press(screen.getByRole('button', { name: 'Change date and apply' }));
  expect(screen.queryByRole('button', { name: 'Collapse options' })).toBeNull();
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Aligned only after confirmation'); expect(mockGoogle.submit).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ recurrence: { frequency: 'weekly', interval: 1, weekdays: weekend ? [1, 2, 3, 4, 5] : [6, 7] } }));
});
it('selects a date-derived monthly ordinal directly from the preset-only dropdown', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Monthly ordinal');
  await fireEvent.press(screen.getByRole('button', { name: 'Does not repeat' }));
  await fireEvent.press(screen.getByRole('button', { name: /^Monthly on the / }));
  expect(screen.queryByRole('button', { name: 'Collapse options' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm and create' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ recurrence: { frequency: 'monthly', interval: 1, ordinal: Math.ceil(new Date().getDate() / 7), weekday: (new Date().getDay() + 6) % 7 + 1 } }));
});
it('loads the true master anchor before editing an entire series from a later occurrence', async () => {
  const date = new Date().toLocaleDateString('en-CA');
  mockGoogle.events = [{ id: 'later', title: 'Recurring', date, endDate: date, start: '09:00', end: '10:00', editable: true, etag: 'instance-etag', recurringEventId: 'master', originalStartTime: date + 'T09:00:00Z' }];
  mockGoogle.inspectEvent.mockResolvedValue({ id: 'master', title: 'Recurring', date: '2026-01-01', endDate: '2026-01-01', start: '09:00', end: '10:00', editable: true, etag: 'master-etag', recurrence: { frequency: 'daily', interval: 2, count: 3 }, series: true });
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Recurring, 09:00, View details' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  expect(mockGoogle.inspectEvent).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Entire series' }));
  expect(mockGoogle.inspectEvent).toHaveBeenCalledWith('master'); expect(screen.getByText('Changes apply to the entire series')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm changes' }));
  expect(screen.queryByRole('button', { name: 'Custom…' })).toBeNull();
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'master', etag: 'master-etag', date: '2026-01-01', scope: 'series', recurrence: { frequency: 'daily', interval: 2, count: 3 } }));
});

it('shows the saved Google reminder in the edit form and lets the user turn it off', async () => {
  const date = new Date().toLocaleDateString('en-CA');
  mockGoogle.events = [{ id: 'with-reminder', title: 'Reminder meeting', date, endDate: date,
    start: '09:00', end: '10:00', editable: true, etag: 'v1', reminderMinutes: 15 }];
  await show();
  await fireEvent.press(screen.getByRole('button', { name: /Reminder meeting, 09:00/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
  expect(screen.getByText('15 min before')).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Set a reminder' }));
  expect(screen.getByRole('checkbox', { name: 'Set a reminder', checked: false })).toBeTruthy();
  expect(screen.queryByText('15 min before')).toBeNull();
  expect(screen.queryByText('Keep existing setting')).toBeNull();
  expect(screen.queryByText('Turn off reminders')).toBeNull();
  expect(screen.queryByText('Reminders will be off')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm changes' }));
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'with-reminder', reminderMinutes: null }));
});

it.each(['google', 'device'])('offers export beside the active %s source and keeps Today on one line', async source => {
  mockInitialSource = source;
  if (source === 'device') mockDevice.binding = accountOne;
  await show();
  const label = source === 'device' ? 'Export device calendar' : 'Export Google Calendar';
  expect(screen.getByRole('button', { name: label })).toBeTruthy();
  expect(screen.getByText('Today')).toHaveProp('numberOfLines', 1);
});

it.each(['unknown', 'pending', 'waiting'])('Part3 shows one actionable %s recovery without creating another event', async state => {
  mockGoogle.operation = { clientRequestId: 'retained-id', state, error: null, retryAt: null };
  await show();
  expect(screen.getByRole('header', { name: 'Awaiting confirmation' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(mockGoogle.retryOperation).toHaveBeenCalledTimes(1); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
it.each(['failed', 'cancelled', 'done'])('Part3 has no dead status action for %s', async state => {
  mockGoogle.operation = { clientRequestId: 'terminal', state, error: null, retryAt: null };
  await show(); expect(screen.queryByRole('button', { name: 'Check status' })).toBeNull();
  expect(mockGoogle.retryOperation).not.toHaveBeenCalled();
});
it('Part3 locks repeated status taps and retains the notice after an unsuccessful check', async () => {
  let finish!: () => void;
  mockGoogle.operation = { clientRequestId: 'unknown', state: 'unknown', error: 'CALENDAR_UNAVAILABLE', retryAt: null };
  mockGoogle.retryOperation.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await show();
  expect(screen.queryByText('Calendar is temporarily unavailable. Try again.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(screen.getByRole('button', { name: 'Check status' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(mockGoogle.retryOperation).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(screen.getByRole('header', { name: 'Awaiting confirmation' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Check status' })).not.toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'View details' }));
  expect(screen.getByRole('button', { name: 'Hide details' })).toBeTruthy();
});
it('Part3 respects the retry time and unlocks after it without dispatching automatically', async () => {
  jest.useFakeTimers();
  try {
    const check = jest.fn();
    await render(<PaperProvider><CalendarRecoveryNotice busy={false} operation={{ state: 'paused', error: 'QUOTA', retryAt: new Date(Date.now() + 2000).toISOString() }} onCheck={check} /></PaperProvider>);
    expect(screen.getByRole('button', { name: 'Check status' })).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(2100); });
    expect(screen.getByRole('button', { name: 'Check status' })).not.toBeDisabled(); expect(check).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});
it('Part3 permission recovery opens one source dialog instead of sending another change', async () => {
  mockGoogle.operation = { clientRequestId: 'permission', state: 'paused', error: 'CALENDAR_PERMISSION_REQUIRED', retryAt: null };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Reconnect' }));
  expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1); expect(mockGoogle.submit).not.toHaveBeenCalled(); expect(mockGoogle.retryOperation).not.toHaveBeenCalled();
});
it('Part3 reports native partial results and reminder uncertainty in Vietnamese large-font dark UI', async () => {
  mockInitialSource = 'device'; mockLanguage = 'vi'; mockDevice.bindings = [accountOne, accountTwo]; mockDevice.binding = accountOne;
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
  mockDevice.createBatch = { children: [accountOne, accountTwo].map((calendar, index) => ({ calendar, state: index ? 'failed' : 'done', reminderUnconfirmed: !index, input: { clientRequestId: String(index), title: 'Cuộc họp dài cần kiểm tra', date: '2026-12-13', start: '09:00', end: '10:00' } })) };
  await show(true); await fireEvent.press(screen.getByRole('button', { name: 'Xem lượt tạo chưa hoàn tất' }));
  expect(screen.queryByText('Đã lưu 1/2')).toBeNull(); expect(screen.getByText('Đã lưu')).toBeTruthy();
  expect(screen.getByText('Chưa xác nhận lời nhắc.')).toBeTruthy(); expect(screen.getByRole('button', { name: 'Tiếp tục lưu' })).toBeTruthy();
  expect(screen.getAllByLabelText('Hộp thoại lịch')).toHaveLength(1); expect(mockDevice.createCopies).not.toHaveBeenCalled();
});

it('Part3 handles a rejected check without losing recovery or replaying a write', async () => {
  const check = jest.fn().mockRejectedValue(new Error('offline'));
  await render(<PaperProvider><CalendarRecoveryNotice busy={false} operation={{ state: 'unknown', error: null, retryAt: null }} onCheck={check} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(screen.getByText('Could not check. Try again.')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Awaiting confirmation' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Check status' })).not.toBeDisabled();
  expect(check).toHaveBeenCalledTimes(1);
});
it('Part3 finishes progress only after confirmation without deleting provider events', async () => {
  mockInitialSource = 'device'; mockDevice.binding = accountOne; mockDevice.bindings = [accountOne];
  mockDevice.createBatch = { children: [{ calendar: accountOne, state: 'unknown', input: { clientRequestId: 'uncertain', title: 'Uncertain sample', date: '2026-12-13', start: '09:00', end: '10:00' } }] };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review unfinished creation' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Finish after reviewing source calendars' }));
  expect(mockDevice.finishCreateBatch).not.toHaveBeenCalled(); expect(screen.getAllByLabelText('Calendar dialog')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'I reviewed the calendars — finish' }));
  expect(mockDevice.finishCreateBatch).toHaveBeenCalledTimes(1); expect(mockDevice.remove).not.toHaveBeenCalled(); expect(mockDevice.createCopies).not.toHaveBeenCalled();
});

it('Part3 keeps confirmed recovery visible on the agenda after closing its editor', async () => {
  mockGoogle.operation = { clientRequestId: 'keep-confirmed', state: 'unknown', error: null, retryAt: null };
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Create task' }));
  expect(screen.getAllByRole('header', { name: 'Awaiting confirmation' })).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
  expect(screen.getByRole('header', { name: 'Awaiting confirmation' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check status' }));
  expect(mockGoogle.retryOperation).toHaveBeenCalledTimes(1); expect(mockGoogle.submit).not.toHaveBeenCalled();
});
