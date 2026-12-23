import type { RepeatRule } from '../calendar/calendar-options.js';
import type { ZaloDraft } from './zalo-bot.store.js';

/** All fixed bot messages. */
export const REPLY = {
  link: (url: string) => `Chào bạn! Bấm link này trên điện thoại có Githot Lens để kết nối Zalo của bạn (dùng được trong 10 phút, đừng gửi cho người khác):\n${url}`,
  linked: (account: string) => `Đã kết nối Zalo này với tài khoản Lens ${account}. Hãy gửi nội dung lịch, ví dụ: "Họp nhóm thứ Ba tuần sau 9h phòng B2".\nKhông phải tài khoản của bạn? Gửi HỦY KẾT NỐI.`,
  unlinked: 'Đã hủy kết nối và xóa các bản nháp chờ duyệt.',
  undone: 'Đã xóa lịch vừa tạo khỏi Google Calendar.',
  notUndone: 'Chưa xóa được lịch vừa tạo, có thể bạn đã sửa nó. Hãy mở Githot Lens để xóa.',
  nothingToUndo: 'Không có lịch nào vừa tạo để xóa. Muốn ngắt Zalo khỏi Lens, gửi HỦY KẾT NỐI.',
  media: 'Ở đây mình chỉ đọc được tin nhắn chữ. Với ảnh hoặc tệp, hãy bấm Chia sẻ rồi chọn Githot Lens.',
  tooLong: 'Tin nhắn quá dài. Hãy gửi phần có lịch, tối đa 4000 ký tự.',
  resend: 'Bạn đã kết nối xong. Hãy gửi lại nội dung lịch giúp mình.',
  unavailable: 'Tính năng tạo lịch đang tạm dừng. Hãy thử lại sau.',
  limited: 'Đã hết lượt trong lúc này. Hãy thử lại sau hoặc tạo lịch trong app Lens.',
  tooManyDrafts: 'Bạn đang có 50 bản nháp chờ. Mở Lens để duyệt bớt rồi gửi tiếp.',
  tooManyEvents: 'Tin nhắn có quá nhiều sự kiện. Mỗi lần hãy gửi tối đa 5 sự kiện.',
  aiFailed: 'Chưa đọc được lịch từ tin nhắn này. Hãy thử gửi lại sau ít phút.',
  usage: 'Hãy gửi nội dung lịch, ví dụ: /lich Họp nhóm thứ Ba tuần sau 9h phòng B2.',
  groupHowToLink: 'Để tạo lịch, bạn cần kết nối trước: nhắn riêng cho mình một câu bất kỳ rồi bấm link mình gửi.',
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
const when = ({ draft }: ZaloDraft) => `${vietnamese(draft.date)} ${draft.allDay ? 'cả ngày' : draft.start ?? 'chưa có giờ'}`;
/** For a group: one line, only what the sender wrote there, and whose event it is. `saved` rows are in the calendar already. */
export function groupDraftReply(rows: ZaloDraft[], sender: string | null, shared = false, saved: ZaloDraft[] = [], pending = false): string {
  const first = saved[0] ?? rows[0], title = first.draft.title.length > 60 ? `${first.draft.title.slice(0, 59)}…` : first.draft.title, count = saved.length + rows.length;
  const who = sender ? ` cho ${groupName(sender)}` : '', more = count > 1 ? ` và ${count - 1} lịch khác` : '';
  const what = saved.length ? pending ? 'Đang lưu lịch' : 'Đã lưu lịch' : 'Đã tạo bản nháp';
  return `${what}${who}: ${title}, ${when(first)}${more}.${rows.length ? saved.length ? ` ${rows.length} lịch cần duyệt trong Lens.` : ' Mở Lens để duyệt.' : ' Sai thì nhắc tên mình và gửi HỦY.'}${shared ? ' Ai dùng Lens bằng email có trong tin cũng nhận được bản nháp.' : ''}`;
}
export const groupName = (name: string) => name.length > 40 ? `${name.slice(0, 39)}…` : name;
export function draftReply(rows: ZaloDraft[]): string { return `Đã tạo ${rows.length} bản nháp, chưa lưu vào lịch:\n${list(rows)}\nMở Lens để duyệt.`; }
/** Only confirmed events are called saved. */
export function savedReply(saved: ZaloDraft[], pending: ZaloDraft[], drafts: ZaloDraft[]): string {
  return [...(saved.length ? [`Đã lưu vào Google Calendar (giờ Việt Nam):\n${list(saved)}`] : []),
    ...(pending.length ? [`Đang lưu vào Google Calendar, hãy xem lại trong Lens sau ít phút:\n${list(pending)}`] : []),
    ...(saved.length ? ['Sai? Trả lời HỦY để xóa.'] : []), ...(drafts.length ? [`Chưa lưu, cần bạn kiểm tra trong Lens:\n${list(drafts)}`] : [])].join('\n');
}
function list(rows: ZaloDraft[]): string {
  const cut = (text: string) => text.length > 100 ? `${text.slice(0, 99)}…` : text;
  return rows.map(({ draft, warnings }) => {
    const day = `${DAYS[new Date(`${draft.date}T12:00:00Z`).getUTCDay()]} ${vietnamese(draft.date)}`;
    const last = draft.endDate && draft.endDate !== draft.date ? ` đến ${vietnamese(draft.endDate)}` : '';
    const time = draft.allDay ? 'cả ngày' : draft.start ? draft.start + (draft.end ? `–${draft.end}` : '') : 'chưa có giờ';
    return [`• ${cut(draft.title)}`, `${day}${last}, ${time}`, ...(draft.location ? [`Địa điểm: ${cut(draft.location)}`] : []),
      ...(draft.recurrence ? [`Lặp: ${repeat(draft.recurrence)}`] : draft.recurrenceNeedsReview ? ['Lặp: cần bạn chọn lại trong Lens'] : []),
      ...(warnings?.some(code => code === 'DATE_NOT_IN_SOURCE' || code === 'TIME_NOT_IN_SOURCE') ? ['Hãy kiểm tra lại ngày giờ.'] : [])].join('\n');
  }).join('\n');
}
