import type { AiToolDefinition } from '../ai/ai.types.js';
import { cleanLocation, groundPlace, groundRepeat, mentionsRepeat, occurrenceEndDate } from '../calendar/calendar-evidence.js';
import { normalizeRepeat, validCalendarDate, type RepeatRule } from '../calendar/calendar-options.js';

export const CALENDAR_INSTRUCTIONS = [
  'Khi tạo lịch, giữ tên, ngày, giờ và nơi lưu đã nêu cho cùng sự kiện. Khi đổi sự kiện, không tự mang thông tin cũ sang.',
  'Chỉ hỏi ngắn gọn phần còn thiếu hoặc mơ hồ. Cần tên, ngày và giờ bắt đầu trừ khi cả ngày. Không bắt buộc giờ kết thúc.',
  'Nếu đã chọn Google Calendar hoặc lịch trên máy, chuyển đúng destination và không hỏi lại. Nếu chưa rõ, để người dùng chọn khi xem lại.',
  'Nếu qua nửa đêm, dùng endDate đúng ngày kết thúc. Không tự suy diễn giờ hay nơi lưu.',
  'Phòng hoặc địa điểm người dùng nêu phải đặt ở location, không lặp lại trong title. Không tự nghĩ ra địa điểm.',
  'Lịch lặp: gọi công cụ đúng một lần với recurrence. Không bao giờ tạo một bản nháp cho từng buổi và không liệt kê từng ngày. Tối đa 5 bản nháp mỗi câu trả lời.',
  'Chỉ dùng recurrence khi người dùng nói rõ lịch lặp. date là buổi đầu tiên đúng thứ; endDate là ngày kết thúc của buổi đó, không phải ngày kết thúc chuỗi.',
  'Chỉ đặt until hoặc count khi người dùng nêu. Nếu cách lặp mơ hồ (như T2-T6) hoặc có ngoại lệ, bỏ recurrence và đặt recurrenceNeedsReview là true.',
].join('\n');

/** Null and unknown keys count as absent, and bad optional extras are dropped: they must never fail the answer. */
function normalizeArguments(input: Record<string, unknown>): Record<string, unknown> {
  const { location: rawLocation, recurrence: rawRepeat, recurrenceNeedsReview, ...rest } = input;
  const { properties, required = [] } = CALENDAR_DRAFT_TOOL.parameters;
  const args = Object.fromEntries(Object.entries(rest).filter(([key, value]) =>
    Object.hasOwn(properties, key) && (value !== null || required.includes(key))));
  const location = cleanLocation(rawLocation);
  let review = recurrenceNeedsReview === true, recurrence: RepeatRule | null = null;
  if (rawRepeat !== undefined && rawRepeat !== null) {
    try {
      if (typeof rawRepeat !== 'object' || Array.isArray(rawRepeat)) throw new Error('CALENDAR_REPEAT_INVALID');
      recurrence = normalizeRepeat({ interval: 1, ...Object.fromEntries(Object.entries(rawRepeat).filter(([, value]) => value !== null)) }, String(args.date));
    } catch { review = true; }
  }
  return { ...args, ...(location ? { location } : {}), ...(recurrence ? { recurrence } : {}), ...(review ? { recurrenceNeedsReview: true } : {}) };
}

/** Removes a place or repetition the user never stated. `earlier` holds previous user turns only, never model text. */
export function groundCalendarDraft(input: Record<string, unknown>, prompt: string, earlier: string[], now: Date): Record<string, unknown> {
  const { location: rawLocation, recurrence: rawRepeat, recurrenceNeedsReview, ...args } = input;
  const said = [...earlier, prompt].join('\n'), cue = mentionsRepeat(prompt) ? prompt : said;
  const { title, location } = groundPlace(String(args.title), rawLocation, said);
  const date = validCalendarDate(args.date) ? args.date : null;
  const { recurrence, stated } = groundRepeat(rawRepeat, date, cue, now.toISOString(), said);
  const review = !recurrence && (recurrenceNeedsReview === true || stated && rawRepeat !== undefined || mentionsRepeat(prompt));
  if (recurrence && validCalendarDate(args.endDate)) args.endDate = occurrenceEndDate(date!, args.endDate,
    typeof args.start === 'string' ? args.start : null, typeof args.end === 'string' ? args.end : null, recurrence, (rawRepeat as RepeatRule).until);
  return { ...args, title, ...(location ? { location } : {}), ...(recurrence ? { recurrence } : {}), ...(review ? { recurrenceNeedsReview: true } : {}) };
}

/**
 * Calendar draft proposal offered to ordinary chat. Argument names match the mobile
 * CalendarDraft fields so the chat client can hand them to Calendar's review without renaming.
 * The tool owner binds it through CHAT_TOOLS; the model only proposes, the user reviews and saves.
 */
export const CALENDAR_DRAFT_TOOL: AiToolDefinition = {
  name: 'propose_calendar_draft',
  description: 'Đề xuất bản nháp sự kiện lịch khi người dùng muốn tạo lịch. Người dùng sẽ xem lại và xác nhận trước khi lưu; không khẳng định đã tạo lịch.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 120, description: 'Tiêu đề ngắn của sự kiện' },
      destination: { type: 'string', enum: ['google', 'device'], description: 'Nơi lưu người dùng đã chọn, bỏ qua khi chưa rõ' },
      date: { type: 'string', maxLength: 10, description: 'Ngày bắt đầu, dạng YYYY-MM-DD' },
      start: { type: 'string', maxLength: 5, description: 'Giờ bắt đầu theo giờ địa phương, dạng HH:mm (24 giờ)' },
      end: { type: 'string', maxLength: 5, description: 'Giờ kết thúc, dạng HH:mm; bỏ trống nếu người dùng không nói' },
      allDay: { type: 'boolean', description: 'true nếu là sự kiện cả ngày' },
      endDate: { type: 'string', maxLength: 10, description: 'Ngày kết thúc dạng YYYY-MM-DD nếu kéo dài nhiều ngày' },
      location: { type: 'string', maxLength: 200, description: 'Phòng hoặc địa điểm người dùng nêu, tối đa 200 ký tự; bỏ qua khi không có' },
      recurrence: {
        type: 'object', description: 'Quy tắc lặp người dùng nêu rõ, dùng một lần cho cả chuỗi; bỏ qua khi không lặp',
        properties: {
          frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
          interval: { type: 'integer', description: 'Khoảng cách lặp, thường là 1' },
          weekdays: { type: 'array', items: { type: 'integer' }, description: 'Bắt buộc với weekly: 1 = thứ Hai … 7 = Chủ nhật' },
          monthDay: { type: 'integer', description: 'Chỉ với monthly: ngày 1-31, -1 là ngày cuối tháng' },
          ordinal: { type: 'integer', description: 'Chỉ với monthly, đi cùng weekday: tuần thứ 1-5, -1 là tuần cuối' },
          weekday: { type: 'integer', description: 'Chỉ đi cùng ordinal: 1 = thứ Hai … 7 = Chủ nhật' },
          until: { type: 'string', maxLength: 10, description: 'Ngày cuối của chuỗi, dạng YYYY-MM-DD; không dùng cùng count' },
          count: { type: 'integer', description: 'Tổng số buổi; không dùng cùng until' },
        },
        required: ['frequency', 'interval'],
      },
      recurrenceNeedsReview: { type: 'boolean', description: 'true khi người dùng muốn lặp nhưng quy tắc mơ hồ hoặc không diễn đạt được' },
    },
    required: ['title', 'date'],
  },
  normalizeArguments,
};

/** Absolute local date so relative phrases ("thứ Hai tới") resolve to the right year. */
export function toolDateContext(now: Date, timeZone = 'Asia/Ho_Chi_Minh'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long' }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `Hôm nay là ${part('weekday')}, ${part('year')}-${part('month')}-${part('day')} (múi giờ ${timeZone}).`;
}
