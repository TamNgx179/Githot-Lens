import { useRef, useState } from 'react';
import { errorMessage, type AdminClient, type ZaloUsage } from '../../api/client';
import { Badge, ErrorNotice, Modal } from '../../shared/Ui';

const count = (value: number | undefined) => value == null ? '—' : value.toLocaleString('vi-VN'), day = (value: string) => value.split('-').reverse().join('/');
const LEVELS = {
  normal: { tone: 'ok', label: 'Bình thường', detail: '' },
  saving: { tone: 'warn', label: 'Tiết kiệm (từ 80%)', detail: 'Bot bỏ các câu hướng dẫn trong nhóm và giảm số trả lời mỗi giờ.' },
  critical: { tone: 'danger', label: 'Sắp cạn (từ 95%)', detail: 'Lịch mới vào thẳng bản nháp trong app kèm thông báo đẩy, bot không hỏi lại trong Zalo. Tin còn lại dành cho link kết nối và kết quả của lịch đang chờ OK.' },
  exhausted: { tone: 'danger', label: 'Zalo ngừng gửi', detail: 'Tin nhắn tới vẫn được xử lý; lịch vào bản nháp trong app. Người mới chưa kết nối được vì không nhận được link.' },
} as const;
/** Day this month's messages run out at the average rate so far; null when they last or there is too little to go on. */
export function zaloRunsOut({ sent, limit, month, observedSince }: ZaloUsage, today: string): string | null {
  if (!sent || !limit || !month || !observedSince || !today.startsWith(month) || sent >= limit) return null;
  const first = observedSince > `${month}-01` ? observedSince : `${month}-01`, days = (Date.parse(today) - Date.parse(first)) / 86_400_000 + 1;
  if (days < 3) return null;
  const date = new Date(Date.parse(today) + Math.floor((limit - sent) / (sent / days)) * 86_400_000).toISOString().slice(0, 10);
  return date.startsWith(month) ? date : null;
}
export const vietnamToday = (now = Date.now()) => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);

export function ZaloPanel({ value, client, canWrite, onChanged }: { value: ZaloUsage | undefined; client: AdminClient; canWrite: boolean; onChanged(): unknown }) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), writing = useRef(false);
  const ready = !!value?.ok && !!value.level && value.limit != null && value.sent != null, level = ready ? LEVELS[value.level!] : null;
  const runsOut = ready ? zaloRunsOut(value, vietnamToday()) : null, days = value?.days ?? [], max = Math.max(1, ...days.map(row => row.sent));
  const retry = async () => {
    if (writing.current || reason.trim().length < 5) return;
    writing.current = true; setBusy(true); setError('');
    try { await client.post('/v1/admin/zalo/retry', { reason: reason.trim() }); setOpen(false); setReason(''); await onChanged(); }
    catch (cause) { setError(errorMessage(cause)); } finally { writing.current = false; setBusy(false); }
  };
  return <section className="panel zalo-panel"><div className="panel-heading"><div><h2>Zalo bot</h2><p>{ready ? `Tháng ${value.month!.slice(5)}/${value.month!.slice(0, 4)}, giờ Việt Nam` : 'Hạn mức tin nhắn'}</p></div>
    <Badge tone={level && value!.configured ? level.tone : value && !value.configured && value.ok ? 'neutral' : level ? level.tone : 'warn'}>{!value || !value.ok || !level ? 'Chưa đọc được số liệu' : !value.configured ? 'Bot đang tắt' : level.label}</Badge></div>
    {ready && <div className="dashboard-grid"><div>
      <div className="rate-stats"><div><span>Tin đã gửi</span><strong>{count(value.sent)} <small>/ {count(value.limit)}</small></strong></div><div><span>Còn lại (ước tính)</span><strong>{count(Math.max(0, value.limit! - value.sent!))}</strong></div></div>
      <progress aria-label="Tin Zalo đã gửi trong tháng" max={value.limit} value={Math.min(value.sent!, value.limit!)} />
      <dl className="mini-stats"><div><dt>Tài khoản đã kết nối</dt><dd>{count(value.users)} <small>/ {count(value.userLimit)}</small></dd></div><div><dt>Nhóm dùng bot (30 ngày)</dt><dd>{count(value.groups)} <small>/ {count(value.groupLimit)}</small></dd></div></dl>
      {value.configured && level!.detail && <div className={'notice ' + (level!.tone === 'danger' ? 'danger' : 'warn')}><div>{level!.detail}{value.retryAt && ` Tự thử lại lúc ${new Date(value.retryAt).toLocaleString('vi-VN')}.`}{!!value.skipped && ` Đã bỏ qua ${count(value.skipped)} trả lời.`}</div>{canWrite && value.retryAt && <button type="button" className="secondary compact" onClick={() => { setError(''); setOpen(true); }}>Thử gửi lại</button>}</div>}
      {runsOut && <div className="notice warn">Theo tốc độ hiện tại, tin nhắn sẽ hết vào {day(runsOut)}.</div>}
      {(value.users! >= value.userLimit! || value.groups! >= value.groupLimit!) && <div className="notice warn">Đã chạm giới hạn {value.users! >= value.userLimit! ? 'người dùng' : 'nhóm'} của gói Zalo. Người hoặc nhóm mới có thể không dùng được bot.</div>}
    </div><div>
      {days.length ? <><div className="chart-legend"><span className="legend-dot" />Tin gửi mỗi ngày</div><div className="daily-chart zalo-chart" role="img" aria-label={days.map(row => `${day(row.date)}: ${row.sent} tin`).join('; ')}>{days.map(row => <div className="daily-column" key={row.date}><strong>{count(row.sent)}</strong><div className="daily-track"><span style={{ height: `${row.sent / max * 100}%` }} /></div><time>{row.date.slice(8)}/{row.date.slice(5, 7)}</time></div>)}</div></> : <p className="muted">Chưa có tin nào được ghi nhận.</p>}
      <p className="muted small">Lens tự đếm{value.observedSince ? ` từ ${day(value.observedSince)}` : ''} vì Zalo không cho xem số còn lại. Số thật có thể cao hơn nếu bot đã gửi tin trước đó.</p>
    </div></div>}
    {open && <Modal title="Thử gửi lại Zalo bot" busy={busy} onClose={() => setOpen(false)}><form onSubmit={event => { event.preventDefault(); void retry(); }}><p>Trả lời kế tiếp sẽ thử gửi qua Zalo ngay. Chỉ dùng khi đã nâng gói hoặc hạn mức đã được mở lại. Thao tác được ghi audit.</p><label>Lý do<input value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={200} required disabled={busy} placeholder="Ví dụ: đã nâng gói Zalo" /></label>{error && <ErrorNotice>{error}</ErrorNotice>}<div className="modal-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>Hủy</button><button type="submit" disabled={busy || reason.trim().length < 5}>{busy ? 'Đang gửi…' : 'Thử gửi lại'}</button></div></form></Modal>}
  </section>;
}
