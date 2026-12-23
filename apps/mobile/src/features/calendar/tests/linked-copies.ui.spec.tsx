import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { CalendarScreen } from '../screens/CalendarScreen';
jest.mock('../hooks/useCalendar', () => ({ useCalendar: () => mockGoogle }));
jest.mock('../hooks/useDeviceCalendar', () => ({ useDeviceCalendar: () => mockDevice }));
jest.mock('../hooks/useCalendarSource', () => ({ useCalendarSource: () => ({ source: mockSource, sourceReady: true, sourceError: null, setSource: async () => true }) }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ language: 'en', effectiveTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone, t: (en: string) => en }) }));
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('lucide-react-native/icons/search', () => () => null);
jest.mock('../components/GoogleCalendarIcon', () => ({ GoogleCalendarIcon: () => null }));
jest.mock('../../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => mockFeedback, FeedbackNotice: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => '8ff68d83-3448-412b-8cb8-d1a01bbfc2ad' }));
const mockFeedback = { show: jest.fn() }; let mockSource: string, mockGoogle: any, mockDevice: any;
const one = { id: '1', identity: 'a'.repeat(64), name: 'One', timezone: 'UTC', writable: true, localOnly: true }, two = { ...one, id: '2', identity: 'b'.repeat(64), name: 'Two' };
const holidays = { ...one, id: '3', identity: 'c'.repeat(64), name: 'Holidays', writable: false };
const today = new Date().toLocaleDateString('en-CA');
const event = (change = {}) => ({ id: 'e', nativeId: '11', title: 'Old', date: today, endDate: today, start: '09:00', end: '10:00', allDay: false, location: 'A1', note: 'secret', editable: true, etag: 'v1', deviceCalendar: one, ...change });
const child = (calendar: any, state: string, error?: string) => ({ calendar, eventId: '1', state, error });
beforeEach(() => {
  mockSource = 'device'; mockFeedback.show.mockClear();
  mockGoogle = { status: { status: 'connected', calendarId: 'g', calendarName: 'G', generation: 1, supportsLocation: true }, events: [], options: [], colors: [], loadColors: jest.fn(async () => []), submit: jest.fn(async () => ({ state: 'pending' })), refresh: jest.fn(), operation: null };
  mockDevice = { ownerKey: 'a', binding: one, bindings: [one, two, holidays], options: [], events: [event()], restored: true, batchRestored: true, colors: [], editBatch: null, submit: jest.fn(async () => ({ saved: true })), remove: jest.fn(),
    loadColors: jest.fn(), createColors: jest.fn(async () => []), showCalendars: jest.fn(async () => [one, two, holidays]), createCopies: jest.fn(), linkedCopies: () => ({ copies: [{ calendar: two, eventId: '21' }], missing: 0 }),
    updateCopies: jest.fn(async () => ({ saved: true, batch: { children: [child(one, 'done'), child(two, 'done')] } })), finishEditBatch: jest.fn(async () => true) };
});
afterEach(() => { cleanup(); });
const tree = () => <PaperProvider settings={{ icon: () => null }}><CalendarScreen /></PaperProvider>;
const press = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('button', { name })); };
const open = async () => { const view = await render(tree()); await press('Old, 09:00, View details'); return view; };
const toggle = () => screen.getByRole('switch', { name: 'Also update in: Two' });

it('updates linked calendars by default with one toast and no dialog', async () => {
  await open(); await press('Edit'); expect(toggle()).toHaveProp('value', true);
  await fireEvent.changeText(screen.getByLabelText('Title'), 'New'); await press('Confirm changes');
  expect(mockDevice.updateCopies).toHaveBeenCalledWith(expect.objectContaining({ title: 'New', eventId: '11', etag: 'v1', calendarId: '1' }), expect.objectContaining({ title: 'Old' }), [{ calendar: two, eventId: '21' }], undefined);
  expect(mockDevice.submit).not.toHaveBeenCalled(); expect(mockFeedback.show.mock.calls).toEqual([['Updated in 2 calendars']]); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('updates only the opened calendar when switched off', async () => {
  await open(); await press('Edit'); await fireEvent(toggle(), 'valueChange', false); await press('Confirm changes');
  expect(mockDevice.updateCopies).not.toHaveBeenCalled(); expect(mockDevice.submit).toHaveBeenCalledTimes(1);
});
it('ignores a double tap while the calendars are being updated', async () => {
  let done!: (value: any) => void; mockDevice.updateCopies.mockImplementation(() => new Promise(resolve => { done = resolve; }));
  await open(); await press('Edit'); const button = screen.getByRole('button', { name: 'Confirm changes' }); await act(async () => { fireEvent.press(button); fireEvent.press(button); });
  expect(mockDevice.updateCopies).toHaveBeenCalledTimes(1); await act(async () => done({ saved: true, batch: { children: [child(one, 'done'), child(two, 'done')] } }));
});
it('lists each calendar when a copy could not be updated', async () => {
  const batch = { children: [child(one, 'done'), child(two, 'skipped', 'DEVICE_CALENDAR_CONFLICT')] };
  mockDevice.updateCopies.mockImplementation(async () => { mockDevice.editBatch = batch; return { saved: true, batch }; });
  await open(); await press('Edit'); await press('Confirm changes');
  expect(screen.getByRole('header', { name: "Some calendars weren't updated" })).toBeTruthy(); expect(screen.getByText('Updated')).toBeTruthy(); expect(screen.getByText(/changed elsewhere/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull(); expect(mockFeedback.show).not.toHaveBeenCalled(); await press('Close'); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('surfaces an unfinished update after a restart, blocks a second one and resumes only on request', async () => {
  mockDevice.editBatch = { children: [child(one, 'done'), child(two, 'failed', 'DEVICE_CALENDAR_PERMISSION_REQUIRED')] };
  await open(); expect(mockDevice.updateCopies).not.toHaveBeenCalled(); await press('Edit'); expect(screen.queryByLabelText('Title')).toBeNull();
  await press('Close'); await press('Review unfinished update'); await press('Try again');
  expect(mockDevice.updateCopies).toHaveBeenCalledWith(); expect(mockFeedback.show.mock.calls).toEqual([['Updated in 2 calendars']]); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('closes the form of the previous account and shows no result from it', async () => {
  let done!: (value: any) => void; mockDevice.updateCopies.mockImplementation(() => new Promise(resolve => { done = resolve; }));
  const view = await open(); await press('Edit'); await press('Confirm changes'); mockDevice = { ...mockDevice, ownerKey: 'b', events: [], linkedCopies: () => ({ copies: [], missing: 0 }) };
  await view.rerender(tree()); await act(async () => done({ saved: true, batch: { children: [child(one, 'done')] } })); expect(mockFeedback.show).not.toHaveBeenCalled(); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
it('changes one occurrence only in the opened calendar and says so', async () => {
  mockDevice.events = [event({ recurringEventId: '11', originalStartTime: '1', recurrence: { frequency: 'daily', interval: 1 } })];
  await open(); await press('Edit'); await fireEvent.press(screen.getByRole('button', { name: /this/i }));
  expect(screen.getByText(/Only this calendar changes/)).toBeTruthy(); await press('Confirm changes'); expect(mockDevice.updateCopies).not.toHaveBeenCalled(); expect(mockDevice.submit).toHaveBeenCalledWith(expect.objectContaining({ scope: 'instance' }));
});
it('says that deleting keeps the other copies', async () => { await open(); await press('Delete event'); expect(screen.getByText('Copies in other calendars are kept.')).toBeTruthy(); });
it('explains a read-only calendar and creates an editable copy only after confirmation', async () => {
  mockDevice.binding = null; mockDevice.events = [event({ editable: false, deviceCalendar: holidays, recurrence: { frequency: 'daily', interval: 1 } })];
  await open(); expect(screen.getByText(/This calendar is read-only/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  await press('Make an editable copy'); expect(screen.getByLabelText('Title')).toHaveDisplayValue('Old'); expect(screen.queryByText(/secret/)).toBeNull(); expect(mockDevice.createCopies).not.toHaveBeenCalled();
  await press('Confirm and create');
  const [draft, targets] = mockDevice.createCopies.mock.calls[0]; expect(targets).toEqual([one]); expect(draft).toMatchObject({ title: 'Old', date: today, start: '09:00', end: '10:00', location: 'A1', recurrence: { frequency: 'daily', interval: 1 }, colorKey: null });
  expect(draft).not.toHaveProperty('note');
});
it('points an unsupported event type to its own app and drops its repeat', async () => {
  mockSource = 'google'; mockGoogle.events = [event({ editable: false, deviceCalendar: undefined, recurrence: { frequency: 'daily', interval: 1 } })];
  await open(); expect(screen.getByText(/Edit it in its calendar app/)).toBeTruthy(); await press('Make an editable copy'); await press('Confirm and create');
  expect(mockGoogle.submit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Old', recurrence: null })); expect(mockGoogle.submit.mock.calls[0][0]).not.toHaveProperty('eventId');
});
it('selects the created day and shows a single toast', async () => {
  mockDevice.createCopies.mockImplementation(async (draft: any) => ({ children: [{ calendar: one, state: 'done', input: { ...draft, clientRequestId: 'x' } }] }));
  await render(tree()); await press('Create task'); await fireEvent.changeText(screen.getByLabelText('Title'), 'Quick'); await press('Confirm and create');
  expect(mockFeedback.show.mock.calls).toEqual([['Created · One']]); expect(screen.queryByLabelText('Calendar dialog')).toBeNull();
});
