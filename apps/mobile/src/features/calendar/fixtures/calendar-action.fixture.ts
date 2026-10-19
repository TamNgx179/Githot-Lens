import { createCalendarAction, type CalendarAction, type CalendarDraftReview } from '../contracts';

/** Explicit contract fixture. Not exported from the production feature boundary. No native/API writes. */
export function createCalendarActionFixture(): { action: CalendarAction; reviews: readonly CalendarDraftReview[] } {
  const reviews: CalendarDraftReview[] = [];
  const action = createCalendarAction({ currentSession: () => 'fixture-session', openReview: review => { reviews.push(review); } });
  return { action: { ...action, mode: 'fixture' }, get reviews() { return [...reviews]; } };
}
