import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { CalendarScreen } from '../screens/CalendarScreen';
import { RepeatDropdown } from '../components/EventOptions';
import { parseDate, shiftDate } from '../model/calendar-model';
jest.mock('../hooks/useCalendar', () => ({ useCalendar: () => mockGoogle }));
jest.mock('../hooks/useDeviceCalendar', () => ({ useDeviceCalendar: () => mockDevice }));
jest.mock('../hooks/useCalendarSource', () => ({ useCalendarSource: () => ({ source: mockSource, sourceReady: true, sourceError: null, setSource: async () => true }) }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: 'en', effectiveTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone, t: (en: string) => en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('lucide-react-native/icons/search', () => () => null);
jest.mock('../components/GoogleCalendarIcon', () => ({ GoogleCalendarIcon: () => null }));
jest.mock('../../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: jest.fn() }), FeedbackNotice: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad' }));
let mockSource = 'google', mockGoogle: any, mockDevice: any;
const today = new Date().toLocaleDateString('en-CA'), date = '2026-10-26'; // Monday
const colors = [{ key: '1', color: '#039BE5', name: 'Blue' }];
beforeEach(() => {
  mockSource = 'google';
  mockGoogle = { status: { status: 'connected', calendarId: 'g', calendarName: 'G', generation: 1, supportsLocation: true }, events: [], options: [], colors, loadColors: jest.fn(async () => colors), submit: jest.fn(async () => ({ state: 'pending' })), refresh: jest.fn(), operation: null };
  mockDevice = { binding: null, bindings: [], options: [], events: [], restored: true, submit: jest.fn(async () => ({ saved: true })), loadColors: jest.fn(), showCalendars: jest.fn(async () => []) };
});
afterEach(() => { cleanup(); });
const show = (externalReview?: any) => render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={externalReview} /></PaperProvider>);
const review = (draft: object = {}, notes?: object) => ({ source: 'document', requestId: '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad',
  draft: { title: 'Họp', date, endDate: date, start: '09:00', end: '10:00', allDay: false, ...draft }, ...(notes ? { review: notes } : {}) });
const save = async (name = 'Confirm and create') => { await fireEvent.press(screen.getByRole('button', { name })); };
const field = () => screen.getByLabelText('Location or room');
const event = (change = {}) => ({ id: 'e', nativeId: '9', title: 'Old', date: today, endDate: today, start: '09:00', end: '10:00', allDay: false, location: 'Room 1', note: '', editable: true, etag: 'v1', ...change });
const edit = async () => { await fireEvent.press(screen.getByRole('button', { name: 'Old, 09:00, View details' })); await fireEvent.press(screen.getByRole('button', { name: 'Edit' })); };

it('prefills an editable location and saves it with the visible repeat to Google', async () => {
  const recurrence = { frequency: 'weekly', interval: 1, weekdays: [1, 3], until: '2027-06-30' };
  await show(review({ location: 'Phòng A3', recurrence }));
  expect(field()).toHaveDisplayValue('Phòng A3');
  expect(screen.getByText(/Repeats: .*Mon, Wed · until 30\/06\/2027/)).toBeTruthy();
  await fireEvent.changeText(field(), ' Phòng B1 '); await save();
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ location: 'Phòng B1', recurrence }));
});
it('explains when Google cannot store a location and omits the unsupported field', async () => {
  delete mockGoogle.status.supportsLocation; await show(review({ location: 'A3' }));
  expect(screen.getByText(/Saving a location to Google Calendar is not available yet/)).toBeTruthy();
  await save(); expect(mockGoogle.submit.mock.calls[0][0]).not.toHaveProperty('location');
});
it('never sends an untouched location, even when it exceeds the input limit', async () => {
  const location = 'a'.repeat(300); mockGoogle.events = [event({ location })];
  await show(); await edit(); expect(field()).toHaveDisplayValue(location);
  await fireEvent.changeText(screen.getByLabelText('Title'), 'New'); await save('Confirm changes');
  expect(mockGoogle.submit).toHaveBeenCalledTimes(1); expect(mockGoogle.submit.mock.calls[0][0]).not.toHaveProperty('location');
});
it('clears an existing device location only when the user empties it', async () => {
  const deviceCalendar = { id: '7', identity: 'seven', name: 'Phone', timezone: 'UTC', writable: true, localOnly: true };
  mockSource = 'device'; Object.assign(mockDevice, { binding: deviceCalendar, bindings: [deviceCalendar], events: [event({ deviceCalendar })] });
  await show(); await edit(); await fireEvent.changeText(field(), ''); await save('Confirm changes');
  expect(mockDevice.submit).toHaveBeenCalledWith(expect.objectContaining({ location: '' }));
});
it('shows a source mismatch with its quote without blocking, then removes it after a correction', async () => {
  await show(review({}, { warnings: ['TIME_NOT_IN_SOURCE'], quote: 'Họp sáng thứ Hai', extracted: { date, endDate: date, start: '09:00', end: '10:00' } }));
  expect(screen.getByText(/Check the time/)).toBeTruthy(); expect(screen.getByText(/Họp sáng thứ Hai/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Confirm and create' })).not.toBeDisabled();
  await fireEvent(screen.getByRole('switch', { name: 'All day' }), 'valueChange', true);
  expect(screen.queryByText(/Check the time/)).toBeNull();
  await save(); expect(mockGoogle.submit.mock.calls[0][0]).not.toHaveProperty('review');
});
it('suggests misread marks in a proposed title and changes it only on request', async () => {
  await show(review({ title: 'Gặp cổ vấn' }));
  expect(screen.getByText(/Check the accents in “cổ vấn”/)).toBeTruthy(); expect(screen.getByLabelText('Title')).toHaveDisplayValue('Gặp cổ vấn');
  await fireEvent.press(screen.getByRole('button', { name: 'Change to “Gặp cố vấn”' }));
  expect(screen.getByLabelText('Title')).toHaveDisplayValue('Gặp cố vấn'); expect(screen.queryByText(/Check the accents/)).toBeNull();
  await save(); expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Gặp cố vấn' }));
});
it('drops the suggestion once the title is edited and saves an unchanged title as it is', async () => {
  await show(review({ title: 'Gặp cổ vấn' })); await fireEvent.changeText(screen.getByLabelText('Title'), 'Gặp cổ vấn An');
  expect(screen.queryByText(/Check the accents/)).toBeNull(); await save();
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Gặp cổ vấn An' }));
});
it('keeps one event for an unsupported repeat and tells the user', async () => {
  await show(review({}, { warnings: ['RECURRENCE_NEEDS_REVIEW'] }));
  expect(screen.getByText(/Only one event will be created/)).toBeTruthy(); await save();
  expect(mockGoogle.submit.mock.calls[0][0].recurrence).toBeUndefined();
});
it('moves the start date for a proposed repeat only after an explicit tap', async () => {
  const proposedRepeat = { frequency: 'weekly', interval: 1, weekdays: [2] };
  await show(review({}, { warnings: ['RECURRENCE_NEEDS_REVIEW'], proposedRepeat }));
  await fireEvent.press(screen.getByRole('button', { name: 'Start on 27/10/2026 and repeat' }));
  expect(screen.queryByText(/Only one event will be created/)).toBeNull(); await save();
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-10-27', endDate: '2026-10-27', recurrence: proposedRepeat }));
});
it('states an endless repeat and lets the user set an end date', async () => {
  await show(review({ recurrence: { frequency: 'daily', interval: 1 } }, { warnings: ['RECURRENCE_NO_END'] }));
  expect(screen.getByText(/no end date$/)).toBeTruthy(); expect(screen.getByText(/The source gives no end date/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Choose repeat end date' }));
  const target = parseDate(shiftDate(date, 3))!.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  await fireEvent.press(screen.getByRole('button', { name: target })); await fireEvent.press(screen.getByRole('button', { name: 'Confirm' }));
  await save(); expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ recurrence: { frequency: 'daily', interval: 1, until: '2026-10-29' } }));
});
it.each([{ count: 4 }, { until: '2027-06-30' }])('keeps the existing end when another preset is chosen: %j', async end => {
  const confirm = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}><RepeatDropdown date={date} value={{ frequency: 'weekly', interval: 1, weekdays: [1], ...end }} onConfirm={confirm} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: /Weekly on Monday/ })); await fireEvent.press(screen.getByRole('button', { name: 'Every day' }));
  expect(confirm).toHaveBeenCalledWith({ frequency: 'daily', interval: 1, ...end }, date);
});
it('reports a review save as started before writing and saved only after confirmation', async () => {
  const report = jest.fn(async () => {}), request = review(), tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={request as any} onReviewSave={report} /></PaperProvider>;
  const view = await render(tree()); await save();
  expect(report.mock.calls).toEqual([[request.requestId, 'started']]); expect(report.mock.invocationCallOrder[0]).toBeLessThan(mockGoogle.submit.mock.invocationCallOrder[0]);
  mockGoogle.operation = { clientRequestId: request.requestId, state: 'done', event: event(), error: null, retryAt: null }; await view.rerender(tree());
  expect(report).toHaveBeenLastCalledWith(request.requestId, 'saved');
});
it.each(['done', 'unknown'])('reports a device batch result of %s honestly', async state => {
  const calendar = { id: '7', identity: 'seven', name: 'Phone', timezone: 'UTC', writable: true, localOnly: true }, report = jest.fn(async () => {}), request = review();
  mockSource = 'device'; Object.assign(mockDevice, { binding: calendar, bindings: [calendar], batchRestored: true, showCalendars: jest.fn(async () => [calendar]), createColors: jest.fn(async () => colors),
    createCopies: jest.fn(async () => ({ children: [{ state, calendar, input: { clientRequestId: 'x', title: 'Họp', date } }] })) });
  await render(<PaperProvider settings={{ icon: () => null }}><CalendarScreen externalReview={request as any} onReviewSave={report} /></PaperProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Save to calendars' }));
  const target = () => screen.getAllByRole('checkbox', { name: /^Create in/ })[0]; if (!target().props.accessibilityState?.checked) await fireEvent.press(target());
  await save(); expect(mockDevice.createCopies).toHaveBeenCalled();
  expect(report.mock.calls).toEqual([[request.requestId, 'started'], ...(state === 'done' ? [[request.requestId, 'saved']] : [])]);
});
