import { CHAT_LIMITS } from './chat-policy';

/**
 * Header prepended to a calendar-mode question, in [English, Vietnamese] order for `t(...)`.
 * The stored prompt carries it so the provider sees the instruction; the transcript hides it.
 */
export const CALENDAR_INSTRUCTIONS = [
  'Prepare a calendar draft for review. Keep details already given for this event, use the latest corrections and ask only what is missing.',
  'Chuẩn bị bản nháp lịch để tôi xem lại. Giữ thông tin đã cho về sự kiện này, ưu tiên thay đổi mới nhất và chỉ hỏi phần còn thiếu.',
] as const;

const LEGACY_HEADERS = [
  'Help me prepare a calendar draft. Ask for missing details, including whether to use Google Calendar or device calendar, and offer a draft for review.',
  'Giúp tôi chuẩn bị bản nháp lịch. Hỏi thông tin còn thiếu, gồm chọn Google Calendar hay lịch trên máy, rồi đưa bản nháp để tôi xem lại.',
] as const;

/** `/lich` or `/lịch` at the start of the composer switches to calendar mode. */
const CALENDAR_SLASH = /^\/l(?:ich|ịch)(?:\s|$)/iu;

/** Counter appears once the question is this close to its limit. */
const COUNTER_MARGIN = 1_000;

/** Strips a known calendar header so the transcript shows what the user typed. */
export function displayPrompt(prompt: string): { text: string; calendar?: true } {
  const header = [...CALENDAR_INSTRUCTIONS, ...LEGACY_HEADERS].find((line) => prompt.startsWith(`${line}\n`));
  return header ? { text: prompt.slice(header.length + 1), calendar: true } : { text: prompt };
}

export interface ComposerSubmission {
  /** Calendar mode, from the tools menu or a `/lich` prefix. */
  calendar: boolean;
  /** What the user wrote, without the slash command. */
  message: string;
  /** Exact prompt that will be queued (header + message in calendar mode). */
  submitted: string;
  /** Characters the user has used, counted the way `limit` is expressed. */
  length: number;
  /** Characters the user may type; smaller in calendar mode because the header shares the budget. */
  limit: number;
  /** Nonempty and within the prompt limit once the header is added. */
  valid: boolean;
  /** Show the remaining-characters counter. */
  nearLimit: boolean;
}

/**
 * Single source of truth for what the composer will send. The counter and the send check use the
 * same budget, so a calendar question is never refused while the counter still shows room.
 */
export function composeSubmission(text: string, calendarMode: boolean | undefined, header: string): ComposerSubmission {
  const calendar = !!calendarMode || CALENDAR_SLASH.test(text);
  const message = text.replace(CALENDAR_SLASH, '').trim();
  const submitted = calendar ? `${header}\n${message}` : text;
  const limit = CHAT_LIMITS.promptChars - (calendar ? header.length + 1 : 0);
  const length = calendar ? message.length : text.length;
  return {
    calendar, message, submitted, length, limit,
    valid: !!message && submitted.length <= CHAT_LIMITS.promptChars,
    nearLimit: length >= limit - COUNTER_MARGIN,
  };
}

/** Groups thousands with `separator`, e.g. 12000 → "12,000" (en) or "12.000" (vi). */
export function groupDigits(value: number, separator: string): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}
