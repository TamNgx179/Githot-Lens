import type { RepeatRule } from '../calendar/calendar-options.js';
import type { ZaloDraft } from './zalo-bot.store.js';
import type { Clash } from './zalo-calendar.saver.js';

/** Vietnam has no daylight saving time. */
const clock = (at: Date) => { const iso = new Date(+at + 7 * 3_600_000).toISOString(); return `${iso.slice(11, 16)} ngày ${iso.slice(8, 10)}/${iso.slice(5, 7)}`; };
/** All fixed bot messages. */
export const REPLY = {
  link: (url: string) => `Chào bạn! Bấm link này trên điện thoại có Githot Lens để kết nối Zalo của bạn (dùng được trong 10 phút, đừng gửi cho người khác):\n${url}`,
  linked: (account: string) => `Đã kết nối Zalo này với tài khoản Lens ${account}. Hãy gửi nội dung lịch, ví dụ: "Họp nhóm thứ Ba tuần sau 9h phòng B2".\nKhông phải tài khoản của bạn? Gửi HỦY KẾT NỐI.`,
  unlinked: 'Đã hủy kết nối và xóa các lịch chưa lưu.',
  undone: 'Đã xóa lịch vừa lưu khỏi Google Calendar.',
  notUndone: 'Chưa xóa được lịch vừa lưu, có thể bạn đã sửa nó. Hãy mở Githot Lens để xóa.',
  toApp: 'Bot sắp hết lượt tin nhắn của tháng nên không hỏi lại ở đây. Lịch của bạn nằm trong Lens, mở app để kiểm tra và lưu. Lịch gửi tiếp cũng vào Lens.',
  dropped: 'Đã bỏ, mình không lưu lịch này.',
  nothingToConfirm: 'Không có lịch nào đang chờ xác nhận. Lịch chờ quá 30 phút được chuyển thành bản nháp trong Lens.',
  notUnderstood: 'Mình chưa hiểu phần cần sửa. Trả lời OK để lưu, HỦY để bỏ, hoặc nhắn lại ngày giờ đúng.',
  nothingToUndo: 'Không có lịch nào đang chờ hoặc vừa lưu để hủy. Muốn ngắt Zalo khỏi Lens, gửi HỦY KẾT NỐI.',
  media: 'Ở đây mình chỉ đọc được tin nhắn chữ. Với ảnh hoặc tệp, hãy bấm Chia sẻ rồi chọn Githot Lens.',
  tooLong: 'Tin nhắn quá dài. Hãy gửi phần có lịch, tối đa 4000 ký tự.',
  resend: 'Bạn đã kết nối xong. Hãy gửi lại nội dung lịch giúp mình.',
  unavailable: 'Tính năng tạo lịch đang tạm dừng. Hãy thử lại sau.',
  stillUnclear: 'Mình chưa rõ ngày giờ. Bạn nhắn rõ hơn giúp mình, ví dụ: "11h ngày 24, 25 và 26/12". Phần đã nói mình vẫn nhớ.',
  limited: 'Đã hết lượt trong lúc này. Hãy thử lại sau, hoặc tự thêm lịch trong mục Lịch của app Lens.',
  aiUsedUp: (at: Date) => `Đã hết lượt AI của hôm nay (tính chung app Lens và Zalo). Bạn nhắn lại được từ ${clock(at)}. Cần gấp thì tự thêm lịch trong mục Lịch của app.`,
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
export const groupName = (name: string) => name.length > 40 ? `${name.slice(0, 39)}…` : name;
const brief = ({ draft }: ZaloDraft) => `${draft.title.length > 60 ? `${draft.title.slice(0, 59)}…` : draft.title}, ${vietnamese(draft.date)}${draft.endDate && draft.endDate !== draft.date ? ` đến ${vietnamese(draft.endDate)}` : ''} ${draft.allDay ? 'cả ngày' : draft.start ? draft.start + (draft.end ? `–${draft.end}` : '') : 'chưa có giờ'}${draft.recurrence ? `, ${repeat(draft.recurrence)}` : ''}`;
const SHARED = 'Ai dùng Lens bằng email có trong tin sẽ nhận bản nháp.';
const WHERE = { ready: 'OK để lưu vào Google Calendar', none: 'OK để lưu qua app Lens (chưa kết nối Google Calendar)', paused: 'OK để chuyển sang Lens (Google Calendar cần kết nối lại)' } as const;
type Target = keyof typeof WHERE;

/** Shows everything that an OK would save. `clashes` tells when the person is busy, so it is for private chats only. */
export function askReply(rows: ZaloDraft[], target: Target, now = new Date(), clashes?: Map<string, Clash[]>): string {
  return `Mình hiểu ${rows.length > 1 ? `${rows.length} lịch` : 'lịch'} như sau (giờ Việt Nam):\n${list(rows, now, clashes)}\n\nĐúng chưa? Trả lời ${WHERE[target]}, HỦY để bỏ, hoặc nhắn phần cần sửa.`;
}
/** For a group: only what the sender wrote there, and whose event it is. */
export function groupAskReply(rows: ZaloDraft[], sender: string | null, target: Target): string {
  const items = rows.map(brief);
  return `${sender ? `${groupName(sender)}, mình` : 'Mình'} hiểu là: ${items.length > 1 ? `\n${items.map(item => `• ${item}`).join('\n')}\n` : `${items[0]}. `}Đúng thì nhắc tên mình và gửi ${WHERE[target]}, HỦY để bỏ, hoặc gửi phần cần sửa.${rows.some(row => row.ask?.shared) ? ` Sau khi bạn OK: ${SHARED}` : ''}`;
}
export type Outcomes = { saved: ZaloDraft[]; pending: ZaloDraft[]; /** Confirmed, saved by the phone. */ phone: ZaloDraft[]; /** Something is still missing. */ unclear: ZaloDraft[]; /** Google could not take it. */ refused: ZaloDraft[] };
/** Only events Google has confirmed are called saved. */
export function resultReply({ saved, pending, phone, unclear, refused }: Outcomes, now = new Date()): string {
  const part = (rows: ZaloDraft[], title: string) => rows.length ? [`${title}\n${list(rows, now)}`] : [];
  return [...part(saved, 'Đã lưu vào Google Calendar:'), ...part(pending, 'Đang lưu vào Google Calendar, hãy xem lại sau ít phút:'),
    ...part(phone, 'Đã xác nhận. Mở Lens để lưu vào lịch máy, hoặc kết nối Google Calendar để lần sau lưu ngay:'),
    ...part(unclear, 'Còn thiếu thông tin nên mình để bản nháp trong Lens:'), ...part(refused, 'Google Calendar chưa nhận, mình để bản nháp trong Lens. Hãy kiểm tra kết nối Google trong app:'),
    ...(saved.length ? ['Muốn xóa lịch vừa lưu, trả lời HỦY.'] : [])].join('\n\n');
}
export function groupResultReply({ saved, pending, phone, unclear, refused }: Outcomes, sender: string | null, shared: boolean): string {
  const count = (rows: ZaloDraft[], title: string) => rows.length ? [`${title}${sender ? ` cho ${groupName(sender)}` : ''}: ${rows.length > 1 ? `${rows.length} lịch` : brief(rows[0])}.`] : [];
  return [...count(saved, 'Đã lưu lịch'), ...count(pending, 'Đang lưu lịch'), ...count([...phone, ...unclear, ...refused], 'Đã chuyển sang Lens, mở app để hoàn tất'), ...(shared ? [SHARED] : [])].join(' ');
}
const vietnamTime = (at: Date) => new Date(+at + 7 * 3_600_000).toISOString();
function clashLine(events: Clash[]): string {
  const [first] = events, start = vietnamTime(first.start), end = vietnamTime(first.end);
  const time = start.slice(0, 10) === end.slice(0, 10) ? `${start.slice(11, 16)}–${end.slice(11, 16)}` : `${start.slice(11, 16)} ${vietnamese(start.slice(0, 10))} đến ${end.slice(11, 16)} ${vietnamese(end.slice(0, 10))}`;
  return `Lưu ý: trùng giờ với lịch đã có, ${time}${events.length > 1 ? ` và ${events.length - 1} lịch khác` : ''}.`;
}
function list(rows: ZaloDraft[], now: Date, clashes?: Map<string, Clash[]>): string {
  const cut = (text: string) => text.length > 100 ? `${text.slice(0, 99)}…` : text;
  return rows.map(({ _id, draft, warnings }) => {
    const day = `${DAYS[new Date(`${draft.date}T12:00:00Z`).getUTCDay()]} ${vietnamese(draft.date)}`;
    const last = draft.endDate && draft.endDate !== draft.date ? ` đến ${vietnamese(draft.endDate)}` : '';
    const time = draft.allDay ? 'cả ngày' : draft.start ? draft.start + (draft.end ? `–${draft.end}` : '') : 'chưa có giờ';
    return [`• ${cut(draft.title)}`, `${day}${last}, ${time}`, ...(draft.location ? [`Địa điểm: ${cut(draft.location)}`] : []),
      ...(draft.recurrence ? [`Lặp: ${repeat(draft.recurrence)}`] : draft.recurrenceNeedsReview ? ['Lặp: cần bạn chọn lại trong Lens'] : []),
      ...(clashes?.get(_id)?.length ? [clashLine(clashes.get(_id)!)] : []),
      ...(!draft.allDay && !(draft.start && draft.end) ? ['Thiếu giờ: hãy nhắn giờ bắt đầu và kết thúc.'] : []),
      ...(Date.parse(`${draft.endDate ?? draft.date}T${draft.allDay ? '23:59' : draft.end ?? draft.start ?? '23:59'}:00+07:00`) < +now && !draft.recurrence ? ['Lưu ý: thời gian này đã qua.'] : []),
      ...(warnings?.some(code => code === 'DATE_NOT_IN_SOURCE' || code === 'TIME_NOT_IN_SOURCE') ? ['Hãy kiểm tra lại ngày giờ.'] : [])].join('\n');
  }).join('\n');
}
