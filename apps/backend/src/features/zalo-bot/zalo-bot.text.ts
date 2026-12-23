import { fold } from '../calendar/calendar-evidence.js';

export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const WHOLE = new RegExp(`^([${CODE_ALPHABET}]{4})([- ]?)([${CODE_ALPHABET}]{4})$`);
// Zero-width, so overlapping candidates are all found.
const ANYWHERE = new RegExp(`(?<![A-Z0-9])(?=([${CODE_ALPHABET}]{4})[- ]?([${CODE_ALPHABET}]{4})(?![A-Z0-9]))`, 'g');

/** The text is exactly one link code. */
export function wholeCode(text: string): string | null {
  const match = WHOLE.exec(text.toUpperCase());
  return match && (match[2] === '-' || /\d/.test(text)) ? match[1] + match[3] : null;
}
/** Everything that could be a link code; real codes always contain a letter and a digit. */
export function possibleCodes(text: string): string[] {
  return [...new Set([...text.toUpperCase().matchAll(ANYWHERE)].map(match => match[1] + match[2]).filter(code => /\d/.test(code) && /[A-Z]/.test(code)))].slice(0, 200);
}

/** Same length as the input, so positions found here are valid in the original. */
function comparable(text: string) { const folded = fold(text); return folded.length === text.length ? folded : text.toLowerCase(); }

/** Removes "@<bot name>" only: not e-mail addresses, longer names or mentions of other people. */
export function stripMention(text: string, names: readonly string[]): string {
  const patterns = names.map(name => comparable(name.normalize('NFC').trim())).filter(Boolean).sort((a, b) => b.length - a.length)
    .map(name => name.split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
  if (!patterns.length) return text.trim();
  const found = new RegExp(`(?<![\\p{L}\\p{N}._%+@-])@\\s?(?:${patterns.join('|')})(?![\\p{L}\\p{N}_]|[.@-][\\p{L}\\p{N}])[ \\t]*[,:]?`, 'gu');
  let result = '', from = 0;
  for (const match of comparable(text).matchAll(found)) { result += `${text.slice(from, match.index)} `; from = match.index + match[0].length; }
  return (result + text.slice(from)).replace(/[ \t]{2,}/g, ' ').trim();
}
/** Optional "/lich" or "/lịch" prefix. */
export function stripCommand(text: string): { text: string; command: boolean } {
  const match = /^\/lich(?![\p{L}\p{N}_])[\s:,]*/u.exec(comparable(text));
  return match ? { text: text.slice(match[0].length).trim(), command: true } : { text, command: false };
}

/** Structure of an update for learning undocumented fields: names and types, never values. */
export function describeShape(value: unknown, depth = 0): unknown {
  if (value === null) return 'null';
  if (Array.isArray(value)) return depth > 5 ? 'array' : [value.length ? describeShape(value[0], depth + 1) : 'empty'];
  if (typeof value !== 'object') return typeof value;
  if (depth > 5) return 'object';
  // A key could itself be an id, for example in a map of members.
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, item]) => [/^[A-Za-z_]{1,40}$/.test(key) ? key : '<key>', describeShape(item, depth + 1)]));
}
