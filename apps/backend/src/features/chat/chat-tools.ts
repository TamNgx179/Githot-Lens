import type { AiToolDefinition } from '../ai/ai.types.js';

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
      date: { type: 'string', maxLength: 10, description: 'Ngày bắt đầu, dạng YYYY-MM-DD' },
      start: { type: 'string', maxLength: 5, description: 'Giờ bắt đầu theo giờ địa phương, dạng HH:mm (24 giờ)' },
      end: { type: 'string', maxLength: 5, description: 'Giờ kết thúc, dạng HH:mm; bỏ trống nếu người dùng không nói' },
      allDay: { type: 'boolean', description: 'true nếu là sự kiện cả ngày' },
      endDate: { type: 'string', maxLength: 10, description: 'Ngày kết thúc dạng YYYY-MM-DD nếu kéo dài nhiều ngày' },
    },
    required: ['title', 'date'],
  },
};

/** Absolute local date so relative phrases ("thứ Hai tới") resolve to the right year. */
export function toolDateContext(now: Date, timeZone = 'Asia/Ho_Chi_Minh'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long' }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `Hôm nay là ${part('weekday')}, ${part('year')}-${part('month')}-${part('day')} (múi giờ ${timeZone}).`;
}
