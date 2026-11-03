import { useEffect, useState } from 'react';
import { errorMessage, type AdminClient, type Page, type ReportItem } from '../../api/client';

const STATUSES = [['open', 'Chờ xử lý'], ['reviewed', 'Đã xác nhận'], ['dismissed', 'Đã bỏ qua']] as const;
const REASONS: Record<string, string> = { incorrect: 'Sai/gây hiểu nhầm', harmful: 'Có hại/xúc phạm', privacy: 'Lộ dữ liệu cá nhân', other: 'Khác' };

/**
 * Reviewers see the excerpt the user chose to send, never the conversation or account id
 * (pseudonymous ownerRef). Excerpts are rendered as plain text, never HTML.
 */
export function ReportsView({ client, canWrite }: { client: AdminClient; canWrite: boolean }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number][0]>('open');
  const [items, setItems] = useState<ReportItem[]>([]), [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true), [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [triage, setTriage] = useState<{ id: string; status: 'reviewed' | 'dismissed' } | null>(null), [reason, setReason] = useState('');
  const load = async (cursor?: string) => {
    setLoading(true);
    try {
      const page = await client.get<Page<ReportItem>>(`/v1/admin/reports?status=${status}` + (cursor ? `&before=${encodeURIComponent(cursor)}` : ''));
      setItems(previous => cursor ? [...previous, ...page.items] : page.items); setNext(page.next);
    } catch (cause) { setMessage({ kind: 'error', text: errorMessage(cause) }); } finally { setLoading(false); }
  };
  useEffect(() => { setItems([]); void load(); }, [status]);
  const submit = async () => {
    if (!triage) return;
    if (reason.trim().length < 5) { setMessage({ kind: 'error', text: 'Nhập lý do 5–300 ký tự.' }); return; }
    setLoading(true);
    try {
      await client.patch(`/v1/admin/reports/${encodeURIComponent(triage.id)}`, { status: triage.status, reason: reason.trim() });
      setMessage({ kind: 'ok', text: `Đã cập nhật báo cáo ${triage.id}.` }); setTriage(null); setReason('');
    } catch (cause) { setMessage({ kind: 'error', text: errorMessage(cause) }); }
    await load();
  };
  return <section>
    <h2>Báo cáo câu trả lời AI</h2>
    <div className="tabs" role="tablist">{STATUSES.map(([value, label]) =>
      <button key={value} type="button" role="tab" aria-selected={status === value} className={status === value ? 'tab active' : 'tab'} onClick={() => { setMessage(null); setStatus(value); }}>{label}</button>)}</div>
    {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>{message.text}</p>}
    {!loading && !items.length && <p className="muted">Không có báo cáo.</p>}
    <ul className="reports">{items.map(item => <li key={item.id}>
      <header><strong className="mono">{item.id}</strong> · {REASONS[item.reason] ?? item.reason} · {new Date(item.createdAt).toLocaleString('vi-VN')}
        <span className="muted small"> · người dùng #{item.ownerRef}{item.model ? ` · ${item.model}` : ''}</span></header>
      <blockquote>{item.excerpt}</blockquote>
      {item.note && <p className="small"><strong>Ghi chú:</strong> {item.note}</p>}
      {canWrite && item.status === 'open' && (triage?.id === item.id
        ? <form className="inline-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label>Lý do ({triage.status === 'reviewed' ? 'xác nhận' : 'bỏ qua'})
            <input value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={300} required autoFocus disabled={loading} /></label>
          <div className="row"><button type="submit" disabled={loading}>Lưu</button>
            <button type="button" className="secondary" onClick={() => { setTriage(null); setReason(''); }}>Hủy</button></div>
        </form>
        : <div className="row">
          <button type="button" onClick={() => { setTriage({ id: item.id, status: 'reviewed' }); setReason(''); }}>Xác nhận vấn đề</button>
          <button type="button" className="secondary" onClick={() => { setTriage({ id: item.id, status: 'dismissed' }); setReason(''); }}>Bỏ qua</button>
        </div>)}
    </li>)}</ul>
    {next && <button type="button" className="secondary" disabled={loading} onClick={() => void load(next)}>Tải thêm</button>}
  </section>;
}
