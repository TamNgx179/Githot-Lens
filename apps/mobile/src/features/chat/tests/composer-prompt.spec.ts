import { CHAT_LIMITS } from '../services/chat-policy';
import { CALENDAR_INSTRUCTIONS, composeSubmission, displayPrompt, groupDigits } from '../services/composer-prompt';
import { canAskAgain, canReport, proposalErrorLabel, proposalLabel, turnStatusLabel } from '../services/chat-turn-copy';
import type { ChatTurn } from '../types/chat.types';

const [english, vietnamese] = CALENDAR_INSTRUCTIONS;
const en = (...copy: readonly string[]) => copy[0];
const vi = (...copy: readonly string[]) => copy[1];

describe('composer submission', () => {
  it('sends plain text unchanged and counts it against the full limit', () => {
    const result = composeSubmission('  Hello Lens  ', false, english);
    expect(result).toMatchObject({ calendar: false, message: 'Hello Lens', submitted: '  Hello Lens  ', limit: CHAT_LIMITS.promptChars, valid: true, nearLimit: false });
    expect(result.length).toBe(14);
  });

  it.each(['/lich họp thứ hai', '/lịch họp thứ hai', '/LICH họp thứ hai'])('treats %s as calendar mode without the command', (text) => {
    const result = composeSubmission(text, false, vietnamese);
    expect(result.calendar).toBe(true);
    expect(result.message).toBe('họp thứ hai');
    expect(result.submitted).toBe(`${vietnamese}\nhọp thứ hai`);
  });

  it('does not treat a word that merely starts with /lich as the command', () => {
    expect(composeSubmission('/lichsu please', false, english)).toMatchObject({ calendar: false, message: '/lichsu please' });
  });

  it('rejects empty messages, including a bare calendar command', () => {
    expect(composeSubmission('   ', false, english).valid).toBe(false);
    expect(composeSubmission('/lich   ', false, english).valid).toBe(false);
    expect(composeSubmission('', true, english).valid).toBe(false);
  });

  it('shrinks the calendar budget by the header so the counter and the send check agree', () => {
    const limit = CHAT_LIMITS.promptChars - english.length - 1;
    const fits = composeSubmission('a'.repeat(limit), true, english);
    expect(fits).toMatchObject({ limit, length: limit, valid: true, nearLimit: true });
    expect(fits.submitted).toHaveLength(CHAT_LIMITS.promptChars);
    const over = composeSubmission('a'.repeat(limit + 1), true, english);
    expect(over).toMatchObject({ length: limit + 1, valid: false });
  });

  it('accepts exactly the prompt limit in plain mode and refuses one more', () => {
    expect(composeSubmission('a'.repeat(CHAT_LIMITS.promptChars), false, english).valid).toBe(true);
    expect(composeSubmission('a'.repeat(CHAT_LIMITS.promptChars + 1), false, english).valid).toBe(false);
  });

  it('shows the counter only within 1,000 characters of the limit', () => {
    expect(composeSubmission('a'.repeat(CHAT_LIMITS.promptChars - 1_001), false, english).nearLimit).toBe(false);
    expect(composeSubmission('a'.repeat(CHAT_LIMITS.promptChars - 1_000), false, english).nearLimit).toBe(true);
  });

  it('round-trips the stored calendar prompt back to what the user typed', () => {
    for (const header of CALENDAR_INSTRUCTIONS) {
      const { submitted } = composeSubmission('/lich Họp nhóm 9h', false, header);
      expect(displayPrompt(submitted)).toEqual({ text: 'Họp nhóm 9h', calendar: true });
    }
    expect(displayPrompt('Ordinary question')).toEqual({ text: 'Ordinary question' });
    // Only an exact header followed by a newline is hidden.
    expect(displayPrompt(`${english} trailing`)).toEqual({ text: `${english} trailing` });
  });
});

describe('digit grouping', () => {
  it.each([[0, '0'], [999, '999'], [1_000, '1,000'], [11_849, '11,849'], [1_234_567, '1,234,567']])('%d → %s', (value, expected) => {
    expect(groupDigits(value, ',')).toBe(expected);
    expect(groupDigits(value, '.')).toBe(expected.replace(/,/g, '.'));
  });
});

describe('turn copy', () => {
  const statuses: ChatTurn['status'][] = ['queued', 'streaming', 'complete', 'interrupted', 'cancelled', 'failed'];

  it('has an English and a Vietnamese label for every status', () => {
    for (const status of statuses) {
      expect(turnStatusLabel(status, en)).toBeTruthy();
      expect(turnStatusLabel(status, vi)).toBeTruthy();
      expect(turnStatusLabel(status, vi)).not.toBe(turnStatusLabel(status, en));
    }
  });

  it('offers ask-again only for turns that ended without a full answer', () => {
    expect(statuses.filter(canAskAgain)).toEqual(['interrupted', 'cancelled', 'failed']);
  });

  it('allows reporting only answers that exist', () => {
    expect(statuses.filter(canReport)).toEqual(['complete', 'interrupted']);
  });

  it('labels calendar proposals and falls back for unknown tools', () => {
    expect(proposalLabel('propose_calendar_draft', en)).toBe('Review calendar draft');
    expect(proposalLabel('something_else', vi)).toBe('Xem đề xuất');
  });

  it('maps known proposal errors and hides unknown causes', () => {
    expect(proposalErrorLabel({ code: 'CALENDAR_DRAFT_INVALID' }, en)).toMatch(/missing a title/);
    expect(proposalErrorLabel({ code: 'CALENDAR_SESSION_CHANGED' }, vi)).toBe('Phiên đã đổi, hãy mở lại.');
    expect(proposalErrorLabel(new Error('provider said something private'), en)).toBe('This suggestion is not supported.');
    expect(proposalErrorLabel(null, en)).toBe('This suggestion is not supported.');
  });
});
