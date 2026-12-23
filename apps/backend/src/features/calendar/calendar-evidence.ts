import { nextCalendarDate, nextRepeatDate, normalizeRepeat, validCalendarDate, type RepeatRule } from './calendar-options.js';

/**
 * Deterministic checks that a model proposal is supported by text the user wrote or selected.
 * They never add facts: unsupported values are removed or flagged for the user's review.
 */
export const LOCATION_MAX = 200;

/** Lower-cases and removes Vietnamese marks one UTF-16 unit at a time, so indexes stay aligned with NFC input. */
export function fold(value: string): string {
  return value.normalize('NFC').replace(/[^\x00-\x7f]/g, char => {
    const plain = char.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
    return plain.length === 1 ? plain : char;
  }).toLowerCase();
}
/** Accents, when typed, separate words that look alike without them ("mới" is not "mỗi", "môn" is not "Mon"). */
function cueText(value: string): string {
  return fold(value.normalize('NFC').toLowerCase()
    .replace(/(?<!\p{L})(?:mới|mời|lễ|trụ|trú|môn|sát|máy|mấy|sếp)(?!\p{L})/gu, '~').replace(/(?<!\p{L})tới(?=\s+\d)/gu, 'den')
    .replace(/[–—−]/g, '-')).replace(/\s+/g, ' ').trim();
}

const VI_DAYS: Record<string, number> = { hai: 1, ba: 2, tu: 3, nam: 4, sau: 5, bay: 6 };
const EN_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
// Short English names collide with Vietnamese words, so they count only inside a list.
const EN_DAY = '(?:mondays?|tues(?:days?)?|wed(?:nesdays?)?|thur(?:s|sdays?)?|fri(?:days?)?|saturdays?|sundays?|(?:mon|tue|thu|sat|sun)(?= ?(?:[,.&/-]|and\\b)))';
const DAY = `(?:thu (?:[2-7]|hai|ba|tu|nam|sau|bay)|t[2-7]|chu nhat|cn|${EN_DAY})`;
const BARE_DAY = '(?:[2-7]|hai|ba|tu|nam|sau|bay|cn)(?= ?(?:$|[,;.&/-](?! ?\\d+ ?(?:[/:h]|gio))|va\\b|hang\\b|moi\\b|tu\\b|luc\\b|\\())';
const JOIN = ' ?(?:,|;|&|/|-|\\bva\\b|\\band\\b) ?(?:va |and )?';
const weekday = (token: string): number => {
  if (token === 'cn' || token === 'chu nhat') return 7;
  const vietnamese = /^(?:thu |t)?([2-7]|hai|ba|tu|nam|sau|bay)$/.exec(token);
  if (vietnamese) return VI_DAYS[vietnamese[1]] ?? Number(vietnamese[1]) - 1;
  return EN_DAYS.findIndex(day => token.startsWith(day)) + 1;
};
const span = (from: number, to: number) => from <= to ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [];

const LIST_DAYS: Record<string, number> = { hai: 2, ba: 3, 'tư': 4, 'năm': 5, 'sáu': 6, 'bảy': 7, 'bẩy': 7, tu: 4, nam: 5, sau: 6, bay: 7, cn: 8, 'chủ nhật': 8, 'chu nhat': 8 };
const LIST_DAY = '(?:[2-7]|hai|ba|tư|năm|sáu|bảy|bẩy|tu|nam|sau|bay|cn|chủ nhật|chu nhat)(?![\\p{L}\\p{N}])';
// A number that belongs to an hour, date or quantity is not a weekday.
const NOT_A_DAY = '(?! ?(?:[/:]|[.-] ?\\d|(?:h|g|giờ|gio|rưỡi|ruoi|am|pm|tháng|thang|người|nguoi|phút|phut|tiếng|tieng|buổi|buoi|tiết|tiet|lần|lan|ngày|ngay)(?!\\p{L})|(?:tuần|tuan)(?! (?:này|nay|sau|tới|toi))))';
// After only two values the next words must confirm the list: "thứ 3 5 người" is not one.
const AFTER_PAIR = /^ ?(?:$|[,;.()\n]|(?:hằng|hàng|hang|mỗi|moi|lúc|luc|từ|tu|đến|den|tại|tai|ở|phòng|phong)(?!\p{L})|(?:(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi) (?:lúc |luc )?)?\d{1,2}(?: ?- ?\d{1,2})? ?(?:h|g|giờ|gio|:))/u;
/** Rewrites "thứ 2 4 6", "thứ hai tư sáu", "thứ 246" and "T3 T5" with commas; anything doubtful is left unchanged. */
function separateDays(value: string): string {
  const join = (days: number[]) => days.map(day => day === 8 ? 'cn' : `thu ${day}`).join(', ');
  const rising = (days: number[]) => days.length > 1 && days.every((day, i) => !i || day > days[i - 1]);
  return value.normalize('NFC').toLowerCase().replace(/[^\S\n]+/g, ' ')
    .replace(/(?<![\p{L}\p{N}])(thứ|thu) ([2-7]{2,6})(?![\p{L}\p{N}])(?! ?(?:[/:]|[.-] ?\d|giờ|gio|tháng|thang))/gu, (whole, _head, digits: string) => {
      const days = [...digits].map(Number); return rising(days) ? join(days) : whole;
    })
    .replace(/(?<![\p{L}\p{N}])t[2-7](?: (?:t[2-7]|cn)(?![\p{L}\p{N}]))+/gu, whole => whole.replace(/ /g, ', '))
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:thứ |thu |t(?=[2-7]))(${LIST_DAY}(?: ${LIST_DAY})+)${NOT_A_DAY}`, 'gu'), (whole, list: string, offset: number, all: string) => {
      const names = list.match(new RegExp(LIST_DAY, 'gu'))!, days = names.map(name => LIST_DAYS[name] ?? Number(name));
      const after = all.slice(offset + whole.length);
      // Without accents "tu", "nam" and "sau" also mean "from", "year" and "next".
      const unclear = names.some(name => ['tu', 'nam', 'sau', 'bay'].includes(name));
      if (!rising(days) || unclear && (names.length < 3 || / nam sau$/.test(list)) || names.length === 2 && !AFTER_PAIR.test(after)) return whole;
      return join(days);
    });
}

type Repeats = { cue: boolean; units: Set<RepeatRule['frequency']>; groups: number[][]; interval: number; unsupported: boolean };
/** Reads only explicitly stated repetition. */
function statedRepeats(value: string): Repeats {
  const text = cueText(separateDays(value)), units = new Set<RepeatRule['frequency']>(), groups: number[][] = [];
  let unsupported = /\btuan (?:chan|le)\b|\b(?:odd|even) weeks?\b|\bngoai tru\b|\btru\b(?! so)|\bexcept\b|\bexcluding\b|\bbo qua\b/.test(text);
  let interval = 1, list = false, dash = false;
  const rest = text.replace(new RegExp(`(?<![\\w])(${DAY})( ?- ?| (?:den|toi|to|through) )(${DAY}|[2-7](?! ?[/:.\\d]| ?(?:h|gio)))(?! ?[-,;&/] ?(?:${DAY}|[2-7]\\b))(?!\\w)`, 'g'), (whole, first, join, last, offset: number) => {
    if (/[-,;&/] ?$/.test(text.slice(0, offset))) return whole;
    // "T2-T6" may mean two days or five; only a worded range is explicit.
    if (join.includes('-')) dash = true; else groups.push(span(weekday(first), weekday(last)));
    return ' ~ ';
  });
  for (const match of rest.matchAll(new RegExp(`(?<!\\w)${DAY}(?:${JOIN}(?:${DAY}|${BARE_DAY}))*(?!\\w)`, 'g'))) {
    const days = [...new Set(match[0].split(new RegExp(JOIN)).filter(Boolean).map(weekday).filter(Boolean))].sort((a, b) => a - b);
    if (days.length > 1) list = true;
    if (days.length) groups.push(days);
  }
  if (/\bngay trong tuan\b|\b(?:every|each) weekday\b|\bon weekdays\b/.test(text)) { groups.push([1, 2, 3, 4, 5]); units.add('weekly'); }
  const vi = '(?:hang|moi)', count = '(\\d{1,2}|hai|ba|bon|two|three|four|other)';
  const words: Record<string, number> = { hai: 2, ba: 3, bon: 4, two: 2, three: 3, four: 4, other: 2 };
  const unit: [RepeatRule['frequency'], string, string][] = [['daily', '(?:ngay|sang|trua|chieu|dem|buoi (?:sang|trua|chieu|toi))', '(?:days?|mornings?|afternoons?|evenings?|nights?)'],
    ['weekly', 'tuan', 'weeks?'], ['monthly', 'thang', 'months?'], ['yearly', 'nam', 'years?']];
  const adverbs = { daily: /\bdaily\b/, weekly: /\bweekly\b/, monthly: /\bmonthly\b/, yearly: /\b(?:yearly|annually)\b/ };
  for (const [frequency, vietnamese, english] of unit) {
    if (new RegExp(`\\b${vi} ${vietnamese}\\b|\\b(?:every|each) ${english}\\b`).test(text) || adverbs[frequency].test(text)) units.add(frequency);
    const spaced = new RegExp(`\\b(?:${vi}|every) ${count} (?:${vietnamese}|${english})\\b|\\b${count} ${vietnamese} (?:mot|1) lan\\b`).exec(text);
    if (spaced) { units.add(frequency); interval = words[spaced[1] ?? spaced[2]] ?? Number(spaced[1] ?? spaced[2]); }
  }
  // Unaccented "moi toi" also means "invite me"; accept it only with accents or a following hour.
  if (/(?:mỗi|hằng|hàng)\s+tối/iu.test(value.normalize('NFC')) || /\b(?:moi|hang) toi (?:luc )?\d/.test(text)) units.add('daily');
  if (/\bcach tuan\b|\bbiweekly\b|\bfortnightly\b/.test(text)) { units.add('weekly'); interval = 2; }
  if (new RegExp(`\\b(?:moi|cac|every|each) ${DAY}(?!\\w)`).test(text)) units.add('weekly');
  // "mỗi tối thứ Ba" is weekly, not every evening.
  const evening = new RegExp(`\\b(hang|moi|cac) (?:buoi )?(sang|trua|chieu|toi|dem|ngay) ${DAY}(?!\\w)`).exec(text);
  if (evening && (list || evening[1] !== 'moi' || evening[2] !== 'toi' || /mỗi/iu.test(value.normalize('NFC')))) { units.delete('daily'); units.add('weekly'); }
  if (list && !/\btuan (?:nay|sau|toi)\b|\b(?:this|next) week\b/.test(text)) units.add('weekly');
  const cue = units.size > 0 || /\blap lai\b|\bdinh ky\b|\brepeat(?:s|ing)?\b|\brecurring\b/.test(text);
  if (dash || !groups.length && /\b\d{1,2} (?:lan|buoi|times) ?(?:\/|mot|moi|1|a|per) ?(?:tuan|week|thang|month)\b/.test(text)) unsupported = true;
  return { cue, units, groups, interval, unsupported };
}
export const mentionsRepeat = (text: string): boolean => statedRepeats(text).cue;

type Day = { day: number; month?: number; year?: number; strong: boolean };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
function statedDates(value: string): Day[] {
  let text = cueText(value); const found: Day[] = [];
  const add = (day: string, month?: string, year?: string, strong = true) => {
    const d = Number(day), m = month === undefined ? undefined : Number(month);
    if (d < 1 || d > 31 || m !== undefined && (m < 1 || m > 12)) return false;
    found.push({ day: d, strong, ...(m !== undefined ? { month: m } : {}), ...(year ? { year: Number(year.length === 2 ? '20' + year : year) } : {}) }); return true;
  };
  const take = (pattern: RegExp, use: (m: RegExpExecArray) => void) => { for (const m of text.matchAll(pattern)) use(m as RegExpExecArray); text = text.replace(pattern, ' ~ '); };
  // Day-first is the default; month-first counts when day-first is impossible or the text is clearly English.
  const english = !/[^\x00-\x7f]/.test(value) && /\b(?:am|pm|from|every|mon|tue|wed|fri|monday|tuesday|wednesday|thursday|friday|saturday|sunday|meeting)\b/.test(text);
  const slash = (a: string, b: string, year?: string) => { const dayFirst = add(a, b, year); if (!dayFirst || english) add(b, a, year); };
  take(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, m => add(m[3], m[2], m[1]));
  // The first day of "24-26/12" or "24 đến 26 tháng 12" shares the written month.
  for (const m of text.matchAll(/(?<![\w:/.])(\d{1,2}) ?(?:-|,|den|toi|va|to|and) ?(?:ngay )?(\d{1,2})(?: ?\/ ?| thang )(\d{1,2})(?!\d)(?:(?: ?\/ ?| nam )(\d{4}))?/g)) add(m[1], m[3], m[4]);
  take(/(?<![\w:])(\d{1,2}) ?thang ?(\d{1,2})(?!\d)(?:(?:,? nam | ?[/,] ?| )(\d{4}))?/g, m => add(m[1], m[2], m[3]));
  take(/(?<![\w:/])(\d{1,2}) ?([/.-]) ?(\d{1,2}) ?\2 ?(\d{4}|\d{2})(?!\d)/g, m => slash(m[1], m[3], m[4]));
  take(/(?<![\w:/])(\d{1,2})\/(\d{1,2})(?![\d/])/g, m => slash(m[1], m[2]));
  const month = (name: string) => String(MONTHS.indexOf(name.slice(0, 3)) + 1);
  take(new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,? (\\d{4}))?`, 'g'), m => add(m[2], month(m[1]), m[3], m[1] !== 'may'));
  take(new RegExp(`(?<![\\w:/])(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}\\b(?:,? (\\d{4}))?`, 'g'), m => add(m[1], month(m[2]), m[3], m[2] !== 'may'));
  take(/(?<![\w:/.-])(\d{1,2})[-.](\d{1,2})(?![\w/.:-]| ?(?:h|g|gio|am|pm|sa|ch)\b)/g, m => add(m[1], m[2], undefined, false));
  take(/\b(?:ngay|mung|mong) (\d{1,2})(?!\d)/g, m => add(m[1]));
  take(/(?<!\w)(\d{1,2})(?:st|nd|rd|th)\b/g, m => add(m[1]));
  return found;
}
const RELATIVE = new RegExp(`\\b(?:hom nay|ngay (?:mai|kia|mot)|(?:sang|trua|chieu|toi|dem) (?:mai|nay)|mai|cuoi tuan|(?:tuan|thang|nam) (?:nay|sau|toi)|\\d+ (?:ngay|tuan|thang) (?:nua|toi|sau)|today|tonight|tomorrow|weekend|next|in \\d+ (?:days?|weeks?|months?)|am lich|tet|thang (?:gieng|chap))\\b|(?<!\\w)(?:this )?${DAY} (?:nay|sau|toi)\\b|\\bthis ${DAY}`);
const ANY_DAY = new RegExp(`(?<!\\w)(?:${DAY}|(?:mon|tue|thu|sat|sun)(?!\\w))(?!\\w)`);
function matchesDate(date: string, days: Day[], reference: string, context: string): boolean {
  const [year, month, day] = date.split('-').map(Number);
  // An omitted year is accepted when it is the nearby one or is written elsewhere in the source.
  const near = Math.abs(Date.parse(date) - Date.parse(reference)) <= 370 * 86400000 || new RegExp(`(?<!\\d)${year}(?!\\d)`).test(context);
  return days.some(d => d.day === day && (d.month === undefined || d.month === month) && (d.year === undefined ? near : d.year === year));
}
function statedDate(date: string, quotes: string, context: string, reference: string, rule?: RepeatRule): boolean {
  const days = statedDates(quotes), text = cueText(quotes);
  if (matchesDate(date, days, reference, context) || RELATIVE.test(text)) return true;
  if (!days.some(d => d.strong) && ANY_DAY.test(text)) return true;
  // "T2-T4-T6 từ 08/09": the first occurrence is calculated from the stated start.
  if (!mentionsRepeat(quotes)) return false;
  return days.some(d => {
    if (!d.month) return false;
    const from = `${d.year ?? date.slice(0, 4)}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    if (!validCalendarDate(from) || from > date) return false;
    if (!rule) return date <= nextCalendarDate(from, 6);
    const { until: _until, count: _count, ...pattern } = rule;
    return nextRepeatDate(pattern, from) === date;
  });
}

function statedTimes(value: string): Set<string> {
  const text = cueText(value), found = new Set<string>();
  const put = (hour: number, minute: number) => { if (hour <= 24 && minute < 60) found.add(`${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`); };
  const add = (hour: number, minute: number, period = '', sure = true) => {
    if (hour > 12 || !period || !sure) { put(hour, minute); if (hour <= 12) put(hour % 12 + 12, minute); if (hour === 12) put(0, minute); return; }
    if (['trua', 'dem'].includes(period)) { put(hour, minute); put(hour % 12 + 12, minute); if (hour === 12) put(0, minute); return; }
    put(hour % 12 + (['pm', 'p.m.', 'ch', 'chieu', 'toi'].includes(period) ? 12 : 0), minute);
  };
  const use = (hour: string, minutes?: string, half?: string, less?: string, period?: string, after = '') => {
    // Unaccented "7h toi 9h" may mean "until", so it cannot fix the half of the day.
    const sure = !(['toi', 'sang'].includes(period ?? '') && /^ ?\d/.test(after));
    const total = Number(hour) * 60 + (half ? 30 : Number(minutes ?? 0)) - Number(less ?? 0);
    if (total >= 0) add(Math.floor(total / 60), total % 60, period, sure);
  };
  const period = '(?: ?(am|pm|a\\.m\\.|p\\.m\\.|sa|ch|sang|trua|chieu|toi|dem)(?![a-z]))?';
  const clock = new RegExp(`(?<![\\w:/.])(\\d{1,2})( ?(?:h|g|gio)(?![a-z])|:)(?:( ?)([0-5]\\d)(?![\\d/]))?( ?phut)?( ?ruoi)?(?: ?kem (\\d{1,2}))?${period}`, 'g');
  for (const m of text.matchAll(clock)) {
    const after = text.slice(m.index + m[0].length);
    use(m[1], m[4], m[6], m[7], m[8], after);
    // "9h 20 người": a separate number is not necessarily minutes.
    if (m[3] && m[4] && !m[5]) use(m[1], undefined, undefined, undefined, m[8], after);
  }
  for (const m of text.matchAll(/(?<![\w:/.])(\d{1,2})(?:\.([0-5]\d))? ?(am|pm|a\.m\.|p\.m\.)(?![a-z])/g)) use(m[1], m[2], undefined, undefined, m[3]);
  for (const m of text.matchAll(/(?<![\w:/.])(\d{1,2})\.([0-5]\d)(?![\d./])/g)) use(m[1], m[2]);
  // The first hour of "7-9pm" or "7 đến 9 giờ" has no unit of its own.
  for (const m of text.matchAll(/(?<![\w:/.])(\d{1,2}) ?(?:-|den|toi|to) ?\d{1,2}(?: ?(?:h|g|gio|am|pm)(?![a-z])|:\d)/g)) use(m[1]);
  if (/\bnoon\b|\bgiua trua\b/.test(text)) put(12, 0);
  if (/\bmidnight\b|\bnua dem\b/.test(text)) put(0, 0);
  return found;
}

export type EvidenceDraft = { date: string | null; endDate: string | null; start: string | null; end: string | null; allDay: boolean };
export type ScheduleWarning = 'DATE_NOT_IN_SOURCE' | 'TIME_NOT_IN_SOURCE' | 'RECURRENCE_NO_END' | 'RECURRENCE_NEEDS_REVIEW';
/** `quotes` is the cited evidence; `context` is only used to recognise a year written elsewhere on the page. */
export function scheduleWarnings(draft: EvidenceDraft, quotes: string, context: string, reference: string, rule?: RepeatRule): ScheduleWarning[] {
  const text = cueText(quotes), times = statedTimes(quotes), warnings: ScheduleWarning[] = [];
  const overnight = !!draft.date && !!draft.start && !!draft.end && draft.end <= draft.start && draft.endDate === nextCalendarDate(draft.date);
  const lastDay = draft.endDate && draft.endDate !== draft.date && !overnight && !rule && !/\b\d+ (?:ngay|dem|days?|nights?)\b/.test(text) ? draft.endDate : null;
  if ([draft.date, lastDay].some(date => date && !statedDate(date, quotes, context, reference, rule))) warnings.push('DATE_NOT_IN_SOURCE');
  const soon = /\b\d+ (?:phut|tieng|gio) nua\b|\bin \d+ (?:min(?:ute)?s?|hours?)\b/.test(text);
  const duration = /(?<!gio |h |\d)\d+ ?(?:phut|tieng|min(?:ute)?s?|hours?|hrs?)\b|\b(?:keo dai|thoi luong|lasts?|trong) \d+/.test(text);
  if (!draft.allDay && !soon && (draft.start && !times.has(draft.start) || draft.end && !times.has(draft.end) && !duration)) warnings.push('TIME_NOT_IN_SOURCE');
  if (rule && !rule.until && !rule.count) warnings.push('RECURRENCE_NO_END');
  if (!rule && mentionsRepeat(quotes)) warnings.push('RECURRENCE_NEEDS_REVIEW');
  return warnings;
}

function statedUntil(until: string, text: string, reference: string): boolean {
  if (matchesDate(until, statedDates(text).filter(d => d.month), reference, text)) return true;
  if (nextCalendarDate(until).slice(8) !== '01') return false;
  const cue = cueText(text), month = Number(until.slice(5, 7));
  return [...cue.matchAll(/\b(?:cuoi|het) thang (\d{1,2})(?!\d)/g)].some(m => Number(m[1]) === month) ||
    month === 12 && /\b(?:cuoi|het) nam\b|\bend of (?:the )?year\b/.test(cue);
}
function statedCount(rule: RepeatRule, text: string): boolean {
  const names = [['mot', 'one'], ['hai', 'two'], ['ba', 'three'], ['bon', 'four'], ['nam', 'five'], ['sau', 'six'], ['bay', 'seven'], ['tam', 'eight'], ['chin', 'nine'], ['muoi', 'ten']][rule.count! - 1] ?? [];
  // "10 tuần" equals ten occurrences only for one occurrence per week.
  const period = rule.interval !== 1 || (rule.weekdays?.length ?? 1) > 1 ? '' : { daily: '|ngay|days?', weekly: '|tuan|weeks?', monthly: '|thang|months?', yearly: '|nam|years?' }[rule.frequency];
  return new RegExp(`(?<![\\w/])(?:${[rule.count, ...names].join('|')}) (?:buoi|lan|sessions?|times|occurrences?${period})\\b`).test(cueText(text));
}
/**
 * Keeps a proposed rule only when `cue` states that repetition. An end that is not written is removed,
 * and a stated repetition that cannot be expressed exactly is left for the user.
 */
export function groundRepeat(value: unknown, date: string | null, cue: string, reference: string, evidence = cue): { recurrence?: RepeatRule; stated: boolean } {
  const stated = statedRepeats(cue);
  if (!stated.cue || value === undefined || value === null || !date) return { stated: stated.cue };
  let rule: RepeatRule | null;
  try { rule = normalizeRepeat(value, date); } catch { return { stated: true }; }
  if (!rule || stated.unsupported || !stated.units.has(rule.frequency) || rule.interval !== stated.interval) return { stated: true };
  if (rule.frequency === 'weekly') {
    const same = (days: number[]) => JSON.stringify([...new Set(days)].sort((a, b) => a - b)) === JSON.stringify(rule!.weekdays);
    if (stated.groups.length ? !stated.groups.some(same) && !same(stated.groups.flat()) : rule.weekdays!.length !== 1) return { stated: true };
  }
  if (rule.frequency === 'monthly') {
    const text = cueText(cue);
    const days = [...text.matchAll(/\b(?:ngay|mung) (\d{1,2}) (?:hang|moi|cua moi) thang\b|\b(?:hang|moi) thang,?(?: vao)?(?: ngay| mung) (\d{1,2})(?![\d/])|\b(\d{1,2})(?:st|nd|rd|th) (?:of )?(?:every|each) month\b/g)].map(m => Number(m[1] ?? m[2] ?? m[3]));
    if (days.length && (rule.ordinal !== undefined || !days.includes(rule.monthDay ?? Number(date.slice(8))))) return { stated: true };
    if (rule.monthDay === -1 && !/\bcuoi (?:cung )?(?:cua )?(?:hang |moi )?thang\b|\blast day\b/.test(text)) return { stated: true };
    if (rule.ordinal !== undefined && !/\bdau(?: tien)?\b|\bcuoi\b|\btuan (?:thu )?\d\b|\b(?:first|second|third|fourth|fifth|last|1st|2nd|3rd|4th|5th)\b|\bthu (?:hai|ba|tu|nam) (?:cua|trong)\b/.test(text)) return { stated: true };
  }
  if (rule.until && !statedUntil(rule.until, evidence, reference)) delete rule.until;
  if (rule.count && !statedCount(rule, evidence)) delete rule.count;
  return { recurrence: rule, stated: true };
}
/** The range end belongs to the rule; each occurrence keeps its own short span. */
export function occurrenceEndDate(date: string, endDate: string, start: string | null, end: string | null, rule: RepeatRule, until?: unknown): string {
  const days = (Date.parse(endDate) - Date.parse(date)) / 86400000;
  if (days < { daily: 1, weekly: 7, monthly: 28, yearly: 365 }[rule.frequency] && (endDate !== until || endDate === date)) return endDate;
  return start && end && end <= start ? nextCalendarDate(date) : date;
}

/** One-line text, or undefined when absent, malformed or too long. Never truncated into a different place. */
export function cleanLocation(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return text && text.length <= LOCATION_MAX ? text : undefined;
}
const words = (value: string) => ` ${fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
function statedLocation(location: string, text: string): boolean {
  const source = words(text);
  const has = (part: string) => {
    const wanted = words(part);
    return !!wanted.trim() && (source.includes(wanted) || /^ (?:phong|room|p) \S/.test(wanted) && source.includes(wanted.replace(/^ \w+/, '')));
  };
  return has(location) || /[,;]/.test(location) && location.split(/[,;]/).filter(part => part.trim()).every(has);
}
const PLACE = /^(.*\S)\s+(?:tai|o|at|in)\s+((?:phong|room|hoi truong|giang duong|toa nha|toa)\s+\S.*)$/;
/** Moves a place out of the title and keeps it only when the text really names it. */
export function groundPlace(rawTitle: string, rawLocation: unknown, text: string): { title: string; location?: string } {
  let title = rawTitle.normalize('NFC').trim(), location = cleanLocation(rawLocation);
  if (location && !statedLocation(location, text)) location = undefined;
  if (!location) {
    const match = PLACE.exec(fold(title)), place = match && cleanLocation(title.slice(title.length - match[2].length));
    if (place && statedLocation(place, text)) location = place;
  }
  if (location) {
    const place = fold(location);
    while (fold(title).endsWith(place)) {
      // Only a linking word or mark shows that the place is not part of the name ("Dọn phòng 305" stays).
      const head = title.slice(0, -place.length);
      const kept = head.replace(/(?:\s+(?:tại|tai|ở|o|at|in)|\s*[-–—,@|:])(?:\s+(?:phòng|phong|room))?\s*$/iu, '').trim();
      if (kept === head.trim() || !kept) break;
      title = kept;
    }
  }
  return { title, ...(location ? { location } : {}) };
}

/** Finds a model quote in the original page. Only NFC and whitespace may differ; words, case and accents may not. */
export function locateQuote(page: string, quote: string, hint?: unknown): { start: number; end: number; quote: string } | null {
  if (!quote.trim() || quote.length > 4000) return null;
  const at = Number.isSafeInteger(hint) ? hint as number : undefined;
  const nearest = (found: number[], position = (index: number) => index) => at === undefined ? found[0] :
    found.reduce((best, index) => Math.abs(position(index) - at) < Math.abs(position(best) - at) ? index : best, found[0]);
  const all = (text: string, part: string) => { const found: number[] = []; for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + 1)) found.push(i); return found; };
  const exact = all(page, quote);
  if (exact.length) { const start = nearest(exact); return { start, end: start + quote.length, quote }; }
  const map = (text: string) => {
    const starts: number[] = [], ends: number[] = []; let out = '', blank = false;
    for (const match of text.matchAll(/\s+|\P{M}\p{M}*|\p{M}+/gu)) {
      const space = /^\s+$/u.test(match[0]), part = space ? ' ' : match[0].normalize('NFC'), end = match.index + match[0].length;
      if (space && blank) { ends[ends.length - 1] = end; continue; }
      blank = space; out += part;
      // Only the first and last units of a combined character are valid boundaries.
      for (let i = 0; i < part.length; i++) { starts.push(i ? -1 : match.index); ends.push(i === part.length - 1 ? end : -1); }
    }
    return { out, starts, ends };
  };
  const source = map(page), wanted = map(quote).out.trim();
  const found = all(source.out, wanted).filter(i => source.starts[i] >= 0 && source.ends[i + wanted.length - 1] >= 0);
  if (!wanted || !found.length) return null;
  const index = nearest(found, i => source.starts[i]), start = source.starts[index], end = source.ends[index + wanted.length - 1];
  return end - start > 4000 ? null : { start, end, quote: page.slice(start, end) };
}
