import { useRef, useState } from 'react';
import { ApiError, errorMessage, type AdminClient, type AdminStatus, type Flag } from '../../api/client';
import { effectiveLabel, planFlagChange } from './flag-change';
import { Badge, Empty, ErrorNotice, Icon, Loading, Modal, PageHeading } from '../../shared/Ui';
import { useRemote } from '../../shared/useRemote';

export function FlagsView({ client, canWrite }: { client: AdminClient; canWrite: boolean }) {
  const list = useRemote<{ items: Flag[] }>(client, '/v1/admin/flags'), status = useRemote<AdminStatus>(client, '/v1/admin/status');
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all'), [target, setTarget] = useState<Flag | null>(null);
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const writing = useRef(false);
  const items = list.data?.items ?? [], filtered = items.filter(flag => (filter === 'all' || (filter === 'on') === flag.enabled) && (flag.label + ' ' + flag.key).toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
  const save = async () => {
    if (!target || writing.current) return;
    const plan = planFlagChange(target, !target.enabled, reason);
    if ('error' in plan) { setError(plan.error); return; }
    writing.current = true; setBusy(true); setError(''); setMessage('');
    try { await client.patch(`/v1/admin/flags/${encodeURIComponent(plan.key)}`, plan.body); setTarget(null); setReason(''); setMessage(`Đã cập nhật ${target.label}. Các tiến trình nhận cờ trong khoảng 5 giây.`); await Promise.all([list.reloadFresh(), status.reloadFresh()]); }
    catch (cause) { const text = errorMessage(cause); setError(text); if (cause instanceof ApiError && cause.code === 'FLAG_REVISION_CONFLICT') { setTarget(null); setMessage(text); await Promise.all([list.reloadFresh(), status.reloadFresh()]); } }
    finally { writing.current = false; setBusy(false); }
  };
  return <><PageHeading title="Cờ tính năng" actions={<button type="button" className="secondary" disabled={list.loading} onClick={() => { void list.reload(); void status.reload(); }}><Icon name="refresh" />Làm mới</button>} />
    <section className="panel"><div className="list-toolbar"><label className="search-field"><Icon name="search" /><span className="sr-only">Tìm tính năng</span><input placeholder="Tìm tính năng…" value={search} onChange={event => setSearch(event.target.value)} /></label><label className="filter-select"><span>Trạng thái cờ</span><select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">Tất cả</option><option value="on">Đang bật</option><option value="off">Đang tắt</option></select></label></div>
    {message && <div className="notice" role="status">{message}</div>}{list.error && <ErrorNotice retry={() => void list.reload()}>{list.error}</ErrorNotice>}
    {status.error && <div className="notice warn">Không đọc được hiệu lực cấu hình. Giá trị cờ vẫn được hiển thị riêng.</div>}
    {!list.data ? !list.error && <Loading /> : !filtered.length ? <Empty title={search || filter !== 'all' ? 'Không tìm thấy tính năng' : 'Chưa có cờ tính năng'} description="Thử đổi bộ lọc hoặc làm mới." /> : <div className="table-wrap"><table className="responsive-table"><thead><tr><th>Tính năng</th><th>Cờ</th><th>Hiệu lực</th><th>Cập nhật</th><th>Thao tác</th></tr></thead><tbody>{filtered.map(flag => { const gate = status.error ? undefined : status.data?.features[flag.key]; return <tr key={flag.key}><td data-label="Tính năng"><strong>{flag.label}</strong><code>{flag.key}</code><details className="row-details"><summary>Chi tiết</summary><p>{flag.description}</p></details></td><td data-label="Cờ"><Badge tone={flag.enabled ? 'ok' : 'neutral'}>{flag.enabled ? 'Bật' : 'Tắt'}</Badge><small className="block muted">rev {flag.revision}</small></td><td data-label="Hiệu lực"><Badge tone={!gate ? 'warn' : gate.configured && gate.flag ? 'ok' : 'neutral'}>{effectiveLabel(gate)}</Badge></td><td data-label="Cập nhật">{flag.updatedAt ? <><time dateTime={flag.updatedAt} title={new Date(flag.updatedAt).toLocaleString('vi-VN')}>{new Date(flag.updatedAt).toLocaleDateString('vi-VN')}</time><p className="small muted wrap-cell">{flag.reason || '—'}</p></> : <span className="muted">Mặc định</span>}</td><td data-label="Thao tác">{canWrite ? <button type="button" className="secondary compact" onClick={() => { setTarget(flag); setReason(''); setError(''); }}>{flag.enabled ? 'Tắt cờ' : 'Bật cờ'}</button> : <span className="muted">Chỉ đọc</span>}</td></tr>; })}</tbody></table></div>}</section>
    {target && <Modal title={`${target.enabled ? 'Tắt' : 'Bật'} ${target.label}`} busy={busy} onClose={() => setTarget(null)}><form onSubmit={event => { event.preventDefault(); void save(); }}><div className="change-preview"><Badge tone={target.enabled ? 'ok' : 'neutral'}>{target.enabled ? 'Bật' : 'Tắt'}</Badge><Icon name="arrow" /><Badge tone={target.enabled ? 'neutral' : 'ok'}>{target.enabled ? 'Tắt' : 'Bật'}</Badge><span>Revision {target.revision}</span></div><label>Lý do thay đổi<textarea autoFocus value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={300} required disabled={busy} rows={3} placeholder="Từ 5–300 ký tự, không dán dữ liệu người dùng" /></label>{error && <ErrorNotice>{error}</ErrorNotice>}<p className="small muted">Thao tác được ghi audit. Nếu cờ vừa đổi ở nơi khác, cần tải lại trước khi lưu.</p><div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setTarget(null)}>Hủy</button><button type="submit" disabled={busy || reason.trim().length < 5}>{busy ? 'Đang lưu…' : 'Xác nhận thay đổi'}</button></div></form></Modal>}
  </>;
}
