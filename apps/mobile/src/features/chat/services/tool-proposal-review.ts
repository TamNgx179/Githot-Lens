import type { CalendarAction } from '../../calendar';
import { proposedLocation, reviewRepeat } from '../../calendar/model/draft-review';
import type { ChatToolProposal } from '../types/chat.types';

export const CALENDAR_DRAFT_TOOL = 'propose_calendar_draft';

export class ToolProposalError extends Error {
  constructor(readonly code: 'TOOL_UNSUPPORTED') { super(code); }
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** One hour after `start`, clamped to 23:59 so the default never crosses midnight. */
function defaultEnd(start: string): string {
  const match = TIME.exec(start);
  if (!match) return '';
  const minutes = Math.min(Number(match[1]) * 60 + Number(match[2]) + 60, 23 * 60 + 59);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Builds Calendar's draft request v2 from model arguments. Only known draft fields are copied;
 * the model cannot set colour or anything else. A repeat is copied only after structured validation;
 * otherwise the single event is kept with a warning. Calendar validates the result.
 */
export function calendarDraftInput(proposal: ChatToolProposal, requestId: string): unknown {
  const args = proposal.arguments;
  const text = (key: string) => typeof args[key] === 'string' ? (args[key] as string).trim() : '';
  const allDay = args.allDay === true;
  const date = text('date');
  const start = allDay ? '' : text('start');
  const end = allDay ? '' : text('end') || defaultEnd(start);
  const { recurrence, ...repeat } = reviewRepeat(args.recurrence, date, args.recurrenceNeedsReview === true);
  const location = proposedLocation(args.location);
  return { version: 2, requestId, ...(args.destination !== undefined ? { destination: args.destination } : {}),
    draft: { title: text('title'), date, start, end, allDay, endDate: text('endDate') || date,
      ...(location ? { location } : {}), ...(recurrence ? { recurrence } : {}) },
    ...(repeat.warnings.length ? { review: repeat } : {}) };
}

/**
 * `onReviewToolProposal` for ChatScreen. Opens the owning feature's review screen only; nothing is
 * written until the user confirms there. Rejections (invalid draft, session change, review
 * unavailable, unsupported tool) propagate so the screen can explain them.
 */
export function createToolProposalReviewer(options: { calendar: CalendarAction; createRequestId(): string }) {
  return async (proposal: ChatToolProposal): Promise<void> => {
    if (proposal.name !== CALENDAR_DRAFT_TOOL) throw new ToolProposalError('TOOL_UNSUPPORTED');
    await options.calendar.openDraft(calendarDraftInput(proposal, options.createRequestId()));
  };
}
