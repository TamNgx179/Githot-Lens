import { createCalendarAction, unavailableCalendarAction, type CalendarDraftReview } from '../../calendar';
import { calendarDraftInput, createToolProposalReviewer } from '../services/tool-proposal-review';
import type { ChatToolProposal } from '../types/chat.types';

const REQUEST_ID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const proposal = (args: Record<string, unknown>, name = 'propose_calendar_draft'): ChatToolProposal => ({ callId: 'call-1', name, arguments: args });

function host(session: () => string | null = () => 'session-a') {
  const reviews: CalendarDraftReview[] = [];
  const action = createCalendarAction({ currentSession: session, openReview: (review) => { reviews.push(review); } });
  return { reviews, review: createToolProposalReviewer({ calendar: action, createRequestId: () => REQUEST_ID }) };
}

describe('chat → calendar draft handoff', () => {
  it.each(['google', 'device'])('keeps an explicit %s destination on the review only', async destination => {
    const { reviews, review } = host();
    await review(proposal({ title: 'Họp', date: '2026-10-26', start: '09:00', destination }));
    expect(reviews[0]).toMatchObject({ requiresConfirmation: true, destination });
    expect(reviews[0].draft).not.toHaveProperty('destination');
  });
  it('opens Calendar review with a validated v2 draft and never writes', async () => {
    const { reviews, review } = host();
    await review(proposal({ title: ' Họp đồ án ', date: '2026-10-26', start: '09:00', end: '10:30' }));
    expect(reviews).toEqual([{ version: 2, requestId: REQUEST_ID, requiresConfirmation: true,
      draft: { title: 'Họp đồ án', date: '2026-10-26', start: '09:00', end: '10:30', allDay: false, endDate: '2026-10-26' } }]);
  });

  it('defaults a missing end to one hour later without crossing midnight', () => {
    expect(calendarDraftInput(proposal({ title: 'A', date: '2026-10-26', start: '09:15' }), REQUEST_ID)).toMatchObject({ draft: { start: '09:15', end: '10:15' } });
    expect(calendarDraftInput(proposal({ title: 'A', date: '2026-10-26', start: '23:30' }), REQUEST_ID)).toMatchObject({ draft: { end: '23:59' } });
    expect(calendarDraftInput(proposal({ title: 'A', date: '2026-10-26', start: '9h' }), REQUEST_ID)).toMatchObject({ draft: { end: '' } });
  });

  it('supports all-day and multi-day drafts', async () => {
    const { reviews, review } = host();
    await review(proposal({ title: 'Hội thảo', date: '2026-11-02', endDate: '2026-11-03', allDay: true, start: '08:00' }));
    expect(reviews[0].draft).toEqual({ title: 'Hội thảo', date: '2026-11-02', start: '', end: '', allDay: true, endDate: '2026-11-03' });
  });

  it('passes a location and validated repeat to review', async () => {
    const { reviews, review } = host(), recurrence = { frequency: 'weekly', interval: 1, weekdays: [1, 3], count: 8 };
    await review(proposal({ title: 'A', date: '2026-10-26', start: '09:00', location: ' Phòng\n A3 ', recurrence }));
    expect(reviews[0].draft).toMatchObject({ location: 'Phòng A3', recurrence }); expect(reviews[0]).not.toHaveProperty('review');
  });

  it('keeps the single event when the model marks a repeat for review', async () => {
    const { reviews, review } = host();
    await review(proposal({ title: 'A', date: '2026-10-26', start: '09:00', recurrenceNeedsReview: true, recurrence: { frequency: 'daily', interval: 1 } }));
    expect(reviews[0].draft).not.toHaveProperty('recurrence'); expect(reviews[0].review?.warnings).toEqual(['RECURRENCE_NEEDS_REVIEW']);
  });

  it('ignores uncontrolled fields and warns about an incomplete repeat', async () => {
    const { reviews, review } = host();
    await review(proposal({ title: 'A', date: '2026-10-26', start: '09:00', colorKey: 'red', recurrence: { frequency: 'daily' }, calendarId: 'x' }));
    expect(Object.keys(reviews[0].draft).sort()).toEqual(['allDay', 'date', 'end', 'endDate', 'start', 'title']);
    expect(reviews[0].review?.warnings).toEqual(['RECURRENCE_NEEDS_REVIEW']);
  });

  it('rejects invalid drafts before any review opens', async () => {
    const { reviews, review } = host();
    for (const args of [{ title: '', date: '2026-10-26', start: '09:00' }, { title: 'A', date: '26/10/2026', start: '09:00' },
      { title: 'A', date: '2026-10-26', start: '10:00', end: '09:00' }, { title: 'A', date: 20261026 }, { title: 'A', date: '2026-10-26' }]) {
      await expect(review(proposal(args))).rejects.toMatchObject({ code: 'CALENDAR_DRAFT_INVALID' });
    }
    expect(reviews).toEqual([]);
  });

  it('refuses unknown tools, missing sessions and unavailable review', async () => {
    await expect(host().review(proposal({ title: 'A' }, 'delete_everything'))).rejects.toMatchObject({ code: 'TOOL_UNSUPPORTED' });
    await expect(host(() => null).review(proposal({ title: 'A', date: '2026-10-26', start: '09:00' }))).rejects.toMatchObject({ code: 'CALENDAR_SESSION_CHANGED' });
    const unavailable = createToolProposalReviewer({ calendar: unavailableCalendarAction, createRequestId: () => REQUEST_ID });
    await expect(unavailable(proposal({ title: 'A', date: '2026-10-26', start: '09:00' }))).rejects.toMatchObject({ code: 'CALENDAR_REVIEW_UNAVAILABLE' });
  });
});
