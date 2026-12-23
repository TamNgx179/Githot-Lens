import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { CalendarJobResult } from '../CalendarJobResult';
import { setAppTimezonePreference } from '../../shared/preferences/timezone';
jest.mock('../FeatureRuntimeProvider', () => ({ useLocalFeatures: () => mockRoot }));
jest.mock('../../shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string) => en }) }));
jest.mock('../../shared/feedback/FeedbackProvider', () => ({ useFeedback: () => ({ show: mockNotice }), FeedbackNotice: () => null }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-crypto', () => ({ randomUUID: () => 'ec178889-53c2-4d51-b2e1-000000000001', digestStringAsync: async () => 'a'.repeat(64), CryptoDigestAlgorithm: { SHA256: 'SHA256' } }));
const mockNavigate = jest.fn(), mockNotice = jest.fn();
let mockRoot: any, output: any, action: any;
beforeEach(() => {
  setAppTimezonePreference('Asia/Ho_Chi_Minh');
  mockRoot = { features: { ownerId: 'owner', epoch: 1, isCurrent: () => true, documents: { select: jest.fn(async () => ({ documentId: 'doc', version: 1, text: 'Họp', pages: [{ page: 1, text: 'Họp' }] })) } }, setCalendarReview: jest.fn() };
  output = { kind: 'calendar-drafts', schemaVersion: 1, source: { documentId: 'doc', documentVersion: 1, contentSha256: 'a'.repeat(64), pages: [1] },
    timezone: 'Asia/Ho_Chi_Minh', provider: 'gemini', model: 'test', drafts: [{ draftId: 'one', title: 'Họp', date: '2026-10-24', start: '09:00', end: '10:00', endDate: '2026-10-24', allDay: false, status: 'ready_for_review', sourceRefs: [{ page: 1, quote: 'Họp', start: 0, end: 3 }] }], truncated: false };
  action = { result: jest.fn(async () => ({ output })) };
});
afterEach(() => { cleanup(); jest.clearAllMocks(); setAppTimezonePreference('system'); });
const show = () => render(<PaperProvider settings={{ icon: () => null }}><CalendarJobResult jobId="job" action={action} /></PaperProvider>);
it('converts prior-zone results into current app review without changing the original result', async () => {
  setAppTimezonePreference('America/New_York');
  const original = JSON.stringify(output);
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await screen.findByText('Calendar drafts');
  await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(mockNavigate).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  await waitFor(() => expect(mockRoot.setCalendarReview).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ date: '2026-10-23', start: '22:00' }) })));
  expect(JSON.stringify(output)).toBe(original);
});
it('requires explicit new dates rather than guessing conversion of incomplete old-zone output', async () => {
  setAppTimezonePreference('America/New_York'); output.drafts[0].endDate = null;
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await screen.findByText('Calendar drafts'); await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(screen.getByRole('button', { name: 'End date' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Check the title, dates and times.');
  expect(mockRoot.setCalendarReview).not.toHaveBeenCalled();
});
it('reads result without navigation/write and only opens existing confirmation form after explicit review', async () => {
  await show(); expect(action.result).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await screen.findByText('Calendar drafts'); expect(mockNavigate).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(mockNavigate).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  await waitFor(() => expect(mockRoot.setCalendarReview).toHaveBeenCalledWith(expect.objectContaining({ source: 'document', draft: expect.objectContaining({ title: 'Họp', start: '09:00' }) })));
  expect(mockNavigate).toHaveBeenCalledWith('Calendar'); expect(action.result).toHaveBeenCalledTimes(2);
});
it('keeps no-events honest and refuses stale source instead of importing', async () => {
  output.drafts = []; await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await screen.findByText('No events found. Review the original text.'); expect(mockRoot.setCalendarReview).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  mockRoot.features.documents.select.mockRejectedValue(new Error('DOCUMENT_VERSION_CHANGED'));
  await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await waitFor(() => expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('source changed'), 'error')); expect(mockNavigate).not.toHaveBeenCalled();
});

it('revalidates the result at confirmation and refuses an expired server result without opening Calendar', async () => {
  await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' }));
  await screen.findByText('Calendar drafts');
  action.result.mockRejectedValueOnce(new Error('JOB_EXPIRED'));
  await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(mockNavigate).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  await waitFor(() => expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('No event was saved'), 'error'));
  expect(mockNavigate).not.toHaveBeenCalled(); expect(mockRoot.setCalendarReview).not.toHaveBeenCalled();
});
it('opens from an explicit parent review request only once, while ordinary rendering does not fetch', async () => {
  const view = (request: number) => <PaperProvider settings={{ icon: () => null }}><CalendarJobResult jobId="job" action={action} reviewRequest={request} /></PaperProvider>;
  const { rerender } = await render(view(0)); expect(action.result).not.toHaveBeenCalled();
  await rerender(view(1)); await screen.findByText('Calendar drafts');
  expect(action.result).toHaveBeenCalledTimes(1); expect(mockNavigate).not.toHaveBeenCalled();
  await rerender(view(1)); expect(action.result).toHaveBeenCalledTimes(1);
});
const open = async () => { await show(); await fireEvent.press(screen.getByRole('button', { name: 'Review extracted drafts' })); await screen.findByText('Calendar drafts'); };
it('hands location, repeat, source quote and warnings to Calendar', async () => {
  const recurrence = { frequency: 'weekly', interval: 1, weekdays: [6], until: '2027-01-30' };
  Object.assign(output.drafts[0], { location: 'Phòng A3', recurrence, warnings: ['TIME_NOT_IN_SOURCE', 'FUTURE_CODE'] });
  await open(); expect(screen.getByText('Location or room: Phòng A3')).toBeTruthy(); expect(screen.getByText(/Repeats: .*until 30\/01\/2027/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(screen.getByLabelText('Location or room')).toHaveDisplayValue('Phòng A3'); expect(screen.getByText(/Check the time/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  await waitFor(() => expect(mockRoot.setCalendarReview).toHaveBeenCalledWith(expect.objectContaining({
    draft: expect.objectContaining({ location: 'Phòng A3', recurrence }), review: expect.objectContaining({ warnings: ['TIME_NOT_IN_SOURCE'], quote: 'Họp' }) })));
});
it.each(['raw rule', 'changed start day'])('keeps a single event and warns for a repeat with a %s', async kind => {
  if (kind === 'changed start day') setAppTimezonePreference('America/New_York');
  output.drafts[0].recurrence = kind === 'raw rule' ? 'RRULE:FREQ=DAILY' : { frequency: 'daily', interval: 1 };
  await open(); await fireEvent.press(screen.getByRole('button', { name: 'Check and edit' }));
  expect(screen.getByText(/Only one event will be created/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Apply to Calendar' }));
  await waitFor(() => expect(mockRoot.setCalendarReview).toHaveBeenCalled());
  const sent = mockRoot.setCalendarReview.mock.calls[0][0];
  expect(sent.draft).not.toHaveProperty('recurrence'); expect(sent.review.warnings).toEqual(['RECURRENCE_NEEDS_REVIEW']);
});
