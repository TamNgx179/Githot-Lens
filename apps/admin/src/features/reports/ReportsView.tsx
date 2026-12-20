import { useRef, useState } from 'react';
import { ApiError, errorMessage, type AdminClient, type ReportItem } from '../../api/client';
import { Badge, Empty, ErrorNotice, Icon, Loading, Modal, PageHeading } from '../../shared/Ui';
import { usePages } from '../../shared/useRemote';
const STATUSES = [['open', 'Chờ xử lý'], ['reviewed', 'Đã xác nhận'], ['dismissed', 'Đã bỏ qua']] as const;
const REASONS: Record<string, string> = { incorrect: 'Sai hoặc gây hiểu nhầm', harmful: 'Có hại hoặc xúc phạm', privacy: 'Dữ liệu cá nhân', other: 'Khác' };
export function ReportsView({ client, canWrite }: { client: AdminClient; canWrite: boolean }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number][0]>('open');
  const page = usePages<ReportItem>(client, '/v1/admin/reports?status=' + status);
  const [target, setTarget] = useState<{ item: ReportItem; status: 'reviewed' | 'dismissed' } | null>(null), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const writing = useRef(false);
  const submit = async () => {
    if (!target || writing.current || reason.trim().length < 5) return;
    writing.current = true; setBusy(true); setError('');
    try { await client.patch(`/v1/admin/reports/${encodeURIComponent(target.item.id)}`, { status: target.status, reason: reason.trim() }); setTarget(null); setMessage('Đã xử lý báo cáo và ghi audit.'); await page.reloadFresh(); }
    catch (cause) { setError(errorMessage(cause)); if (cause instanceof ApiError && cause.code === 'REPORT_ALREADY_TRIAGED') { setTarget(null); setMessage(errorMessage(cause)); await page.reloadFresh(); } }
    finally { writing.current = false; setBusy(false); }
  };
  return <><PageHeading title="Báo cáo AI" actions={<button type="button" className="secondary" disabled={page.loading} onClick={() => void page.reload()}><Icon name="refresh" />Làm mới</button>} />
    <div className="segmented" role="group" aria-label="Trạng thái báo cáo">{STATUSES.map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'selected' : ''} onClick={() => { setStatus(value); setMessage(''); setTarget(null); }}>{label}</button>)}</div>
    {message && <div className="notice ok" role="status">{message}</div>}{page.error && <ErrorNotice retry={() => void page.reload()}>{page.error}</ErrorNotice>}
    <section className="panel">
    {page.loading && !page.data ? <Loading /> : !page.items.length && !page.error ? <Empty title="Không có báo cáo trong mục này" description="Phản hồi phù hợp sẽ xuất hiện khi người dùng gửi báo cáo." icon="report" /> : <ul className="report-list">{page.items.map(item => <li key={item.id} className="report-card"><div className="report-meta"><Badge tone={item.reason === 'privacy' || item.reason === 'harmful' ? 'warn' : 'neutral'}>{REASONS[item.reason] ?? item.reason}</Badge><time>{new Date(item.createdAt).toLocaleString('vi-VN')}</time></div><blockquote>{item.excerpt}</blockquote>{item.note && <p className="report-note"><strong>Ghi chú</strong>{item.note}</p>}<div className="report-footer"><div><code>{item.id}</code><small className="muted">Người dùng #{item.ownerRef}{item.model ? ' / ' + item.model : ''}</small></div>{canWrite && item.status === 'open' && <div className="toolbar"><button type="button" className="secondary compact" onClick={() => { setTarget({ item, status: 'dismissed' }); setReason(''); setError(''); }}>Bỏ qua</button><button type="button" className="compact" onClick={() => { setTarget({ item, status: 'reviewed' }); setReason(''); setError(''); }}><Icon name="check" />Xác nhận vấn đề</button></div>}</div></li>)}</ul>}
    {page.moreError && <ErrorNotice retry={() => void page.more()}>{page.moreError}</ErrorNotice>}{page.next && <div className="pagination"><span>{page.items.length} bản ghi đã tải</span><button type="button" className="secondary" disabled={page.moreBusy || page.loading} onClick={() => void page.more()}>{page.moreBusy ? 'Đang tải…' : 'Tải thêm'}</button></div>}</section>
    {target && <Modal title={target.status === 'reviewed' ? 'Xác nhận vấn đề' : 'Bỏ qua báo cáo'} busy={busy} onClose={() => setTarget(null)}><form onSubmit={event => { event.preventDefault(); void submit(); }}><p className="mono small">{target.item.id}</p><label>Lý do xử lý<textarea autoFocus value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={300} required disabled={busy} rows={3} placeholder="Ghi rõ kết quả xem xét, từ 5–300 ký tự" /></label>{error && <ErrorNotice>{error}</ErrorNotice>}<div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setTarget(null)}>Hủy</button><button type="submit" disabled={busy || reason.trim().length < 5}>{busy ? 'Đang lưu…' : 'Lưu kết quả'}</button></div></form></Modal>}
  </>;
}
