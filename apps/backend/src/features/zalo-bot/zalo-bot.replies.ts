import type { RepeatRule } from '../calendar/calendar-options.js';
import type { ZaloDraft } from './zalo-bot.store.js';

/** All fixed bot messages. Wrong, expired and used codes share one text on purpose. */
export const REPLY = {
  howToLink: 'Chào bạn! Để dùng, mở app Githot Lens, vào phần liên kết Zalo, lấy mã rồi gửi mã đó vào đây.',
  confirm: (account: string) => `Liên kết Zalo này với tài khoản Lens ${account}? Tin nhắn lịch bạn gửi ở đây sẽ thành bản nháp trong tài khoản đó.\nChỉ trả lời OK nếu đó là tài khoản của bạn. Trả lời HUY để bỏ.`,
  linked: 'Đã liên kết. Hãy gửi nội dung lịch, ví dụ: "Họp nhóm thứ Ba tuần sau 9h phòng B2". Gửi HUY để hủy liên kết.',
  linkCancelled: 'Đã bỏ yêu cầu liên kết.',
  unlinked: 'Đã hủy liên kết và xóa các bản nháp chờ duyệt.',
  wrongCode: 'Mã không đúng hoặc đã hết hạn. Hãy lấy mã mới trong app Githot Lens.',
  tooManyCodes: 'Bạn đã nhập sai quá nhiều lần. Hãy thử lại sau một giờ.',
  alreadyLinked: 'Zalo này đã liên kết với một tài khoản Lens. Gửi HUY để hủy liên kết trước khi dùng mã mới.',
  lensAlreadyLinked: 'Tài khoản Lens này đã liên kết với một Zalo khác. Hãy hủy liên kết trong app trước.',
  media: 'Ở đây mình chỉ đọc được tin nhắn chữ. Với ảnh hoặc tệp, hãy bấm Chia sẻ rồi chọn Githot Lens.',
  tooLong: 'Tin nhắn quá dài. Hãy gửi phần có lịch, tối đa 4000 ký tự.',
  resend: 'Bạn đã liên kết xong. Hãy gửi lại nội dung lịch giúp mình.',
  unavailable: 'Tính năng tạo lịch đang tạm dừng. Hãy thử lại sau.',
  limited: 'Đã hết lượt trong lúc này. Hãy thử lại sau hoặc tạo lịch trong app Lens.',
  tooManyDrafts: 'Bạn đang có 50 bản nháp chờ. Mở Lens để duyệt bớt rồi gửi tiếp.',
  tooManyEvents: 'Tin nhắn có quá nhiều sự kiện. Mỗi lần hãy gửi tối đa 5 sự kiện.',
  aiFailed: 'Chưa đọc được lịch từ tin nhắn này. Hãy thử gửi lại sau ít phút.',
  usage: 'Hãy gửi nội dung lịch, ví dụ: /lich Họp nhóm thứ Ba tuần sau 9h phòng B2.',
  groupHowToLink: 'Để tạo lịch, bạn cần liên kết trước: lấy mã trong app Githot Lens rồi nhắn riêng cho mình (không gửi mã vào nhóm).',
  groupCode: 'Mã gửi trong nhóm đã bị hủy để bảo vệ tài khoản. Hãy lấy mã mới trong app và nhắn riêng cho mình.',
  groupMedia: 'Mình chỉ đọc được tin nhắn chữ.',
  groupFailed: 'Chưa tạo được lịch từ tin này. Hãy thử lại sau hoặc nhắn riêng cho mình.',
  needDetails: 'Mình chưa thấy đủ thông tin để tạo lịch. Hãy gửi tên việc, ngày và giờ trong một tin nhắn.',
} as const;

export function maskEmail(email: string): string {
  const [name, domain = ''] = email.split('@');
  return `${name.slice(0, 1)}***@${domain}`;
}
const DAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const short = (day: number) => day === 7 ? 'CN' : `T${day + 1}`;
const vietnamese = (date: string) => date.split('-').reverse().join('/');
function repeat(rule: RepeatRule): string {
  const unit = { daily: 'ngày', weekly: 'tuần', monthly: 'tháng', yearly: 'năm' }[rule.frequency];
  const every = rule.interval === 1 ? `hằng ${unit}` : `mỗi ${rule.interval} ${unit}`;
  const on = rule.weekdays ? ` ${rule.weekdays.map(short).join(', ')}` : rule.monthDay === -1 ? ' ngày cuối tháng' : rule.monthDay ? ` ngày ${rule.monthDay}`
    : rule.ordinal ? ` ${short(rule.weekday!)} ${rule.ordinal === -1 ? 'cuối cùng' : `lần ${rule.ordinal}`}` : '';
  return every + on + (rule.until ? ` đến ${vietnamese(rule.until)}` : rule.count ? `, ${rule.count} lần` : ', chưa có ngày kết thúc');
}
/** For a group: one line, only what the sender wrote there, and whose draft it is. */
export function groupDraftReply(rows: ZaloDraft[], sender: string | null): string {
  const { draft } = rows[0], title = draft.title.length > 60 ? `${draft.title.slice(0, 59)}…` : draft.title;
  const time = draft.allDay ? 'cả ngày' : draft.start ?? 'chưa có giờ', more = rows.length > 1 ? ` và ${rows.length - 1} lịch khác` : '';
  return `Đã tạo bản nháp${sender ? ` cho ${groupName(sender)}` : ''}: ${title}, ${vietnamese(draft.date)} ${time}${more}. Mở Lens để duyệt.`;
}
export const groupName = (name: string) => name.length > 40 ? `${name.slice(0, 39)}…` : name;
export function draftReply(rows: ZaloDraft[]): string {
  const cut = (text: string) => text.length > 100 ? `${text.slice(0, 99)}…` : text;
  const items = rows.map(({ draft, warnings }) => {
    const day = `${DAYS[new Date(`${draft.date}T12:00:00Z`).getUTCDay()]} ${vietnamese(draft.date)}`;
    const last = draft.endDate && draft.endDate !== draft.date ? ` đến ${vietnamese(draft.endDate)}` : '';
    const time = draft.allDay ? 'cả ngày' : draft.start ? draft.start + (draft.end ? `–${draft.end}` : '') : 'chưa có giờ';
    return [`• ${cut(draft.title)}`, `${day}${last}, ${time}`, ...(draft.location ? [`Địa điểm: ${cut(draft.location)}`] : []),
      ...(draft.recurrence ? [`Lặp: ${repeat(draft.recurrence)}`] : draft.recurrenceNeedsReview ? ['Lặp: cần bạn chọn lại trong Lens'] : []),
      ...(warnings?.some(code => code === 'DATE_NOT_IN_SOURCE' || code === 'TIME_NOT_IN_SOURCE') ? ['Hãy kiểm tra lại ngày giờ.'] : [])].join('\n');
  });
  return `Đã tạo ${rows.length} bản nháp, chưa lưu vào lịch:\n${items.join('\n')}\nMở Lens để duyệt.`;
}
