import { createCalendarAction, parseCalendarDraftRequest, unavailableCalendarAction } from '../index';
import { createCalendarActionFixture } from '../fixtures/calendar-action.fixture';
import * as publicApi from '../index';
const request = () => ({ version: 1, requestId: 'ec178889-53c2-4d51-b2e1-38a5a5556789',
  draft: { title: '  Họp nhóm  ', date: '2026-10-17', start: '09:00', end: '10:00' } });
it('opens only an immutable confirmation-required review through the public integration boundary', async () => {
  const openReview = jest.fn(), action = createCalendarAction({ currentSession: () => 'owner/session', openReview });
  const input = request();
  await expect(action.openDraft(input)).resolves.toEqual({ state: 'review-required', requestId: input.requestId });
  const review = openReview.mock.calls[0][0];
  expect(review.requiresConfirmation).toBe(true); expect(review.draft.title).toBe('Họp nhóm');
  expect(Object.isFrozen(review)).toBe(true); expect(Object.isFrozen(review.draft)).toBe(true);
  input.draft.title = 'changed later'; expect(review.draft.title).toBe('Họp nhóm'); expect(openReview).toHaveBeenCalledTimes(1);
});
it.each([null, [], {}, { ...request(), version: 2 }, { ...request(), owner: 'forged' },
  { ...request(), destination: 'google' },
  { ...request(), version: 2, destination: 'unknown', draft: { ...request().draft, endDate: request().draft.date, allDay: false } },
  { ...request(), requestId: 'bad' }, { ...request(), draft: { ...request().draft, date: '2026-02-30' } },
  { ...request(), draft: { ...request().draft, end: '08:00' } }, { ...request(), draft: { ...request().draft, title: ' ' } },
  { ...request(), draft: { ...request().draft, confirmed: true } }])('rejects malformed external drafts without opening review %#', async input => {
  const openReview = jest.fn();
  await expect(createCalendarAction({ currentSession: () => 'session', openReview }).openDraft(input)).rejects.toMatchObject({ code: 'CALENDAR_DRAFT_INVALID' });
  expect(openReview).not.toHaveBeenCalled();
});
it('refuses a missing or changed authenticated session', async () => {
  const openReview = jest.fn();
  await expect(createCalendarAction({ currentSession: () => null, openReview }).openDraft(request())).rejects.toMatchObject({ code: 'CALENDAR_SESSION_CHANGED' });
  expect(openReview).not.toHaveBeenCalled();
  let session = 'a';
  const action = createCalendarAction({ currentSession: () => session, openReview: () => { session = 'b'; } });
  await expect(action.openDraft(request())).rejects.toMatchObject({ code: 'CALENDAR_SESSION_CHANGED' });
});
it('does not turn review failures into success or use a fixture as a default', async () => {
  await expect(unavailableCalendarAction.openDraft(request())).rejects.toMatchObject({ code: 'CALENDAR_REVIEW_UNAVAILABLE' });
  const action = createCalendarAction({ currentSession: () => 'a', openReview: () => { throw new Error('navigation unavailable'); } });
  await expect(action.openDraft(request())).rejects.toThrow('navigation unavailable');
  expect(publicApi).not.toHaveProperty('createCalendarActionFixture');
});
it('provides an explicit isolated review fixture, never a provider write', async () => {
  const first = createCalendarActionFixture(), second = createCalendarActionFixture();
  expect(first.action.mode).toBe('fixture'); await first.action.openDraft(request());
  expect(first.reviews).toHaveLength(1); expect(second.reviews).toHaveLength(0);
  (first.reviews as unknown[]).pop(); expect(first.reviews).toHaveLength(1);
  expect(parseCalendarDraftRequest(request()).version).toBe(1);
});
