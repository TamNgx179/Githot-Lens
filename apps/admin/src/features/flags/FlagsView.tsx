import { useEffect, useState } from 'react';
import { ApiError, errorMessage, type AdminClient, type AdminStatus, type Flag } from '../../api/client';
import { effectiveLabel, planFlagChange } from './flag-change';

export function FlagsView({ client, canWrite }: { client: AdminClient; canWrite: boolean }) {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [gates, setGates] = useState<AdminStatus['features']>({});
  const [editing, setEditing] = useState<{ key: string; enabled: boolean } | null>(null);
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  const load = async () => {
    const [list, status] = await Promise.all([client.get<{ items: Flag[] }>('/v1/admin/flags'), client.get<AdminStatus>('/v1/admin/status').catch(() => null)]);
    setFlags(list.items); if (status) setGates(status.features);
  };
  useEffect(() => { load().catch(error => setMessage({ kind: 'error', text: errorMessage(error) })); }, []);

  const save = async (flag: Flag) => {
    if (!editing) return;
    const plan = planFlagChange(flag, editing.enabled, reason);
    if ('error' in plan) { setMessage({ kind: 'error', text: plan.error }); return; }
    setBusy(true); setMessage(null);
    try {
      await client.patch(`/v1/admin/flags/${encodeURIComponent(plan.key)}`, plan.body);
      setEditing(null); setReason('');
      setMessage({ kind: 'ok', text: `Đã lưu "${flag.label}". API và worker áp dụng trong khoảng 5 giây.` });
      await load();
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
      // 409: the pending action was planned against an old value; close it and show the new value.
      if (error instanceof ApiError && error.code === 'FLAG_REVISION_CONFLICT') { setEditing(null); setReason(''); }
      await load().catch(() => undefined);
    } finally { setBusy(false); }
  };

  if (!flags) return <section aria-busy="true"><h2>Cờ tính năng</h2>{message ? <p role="alert" className="error">{message.text}</p> : <p>Đang tải…</p>}</section>;
  return <section>
    <h2>Cờ tính năng</h2>
    <p className="muted">Cờ chỉ tắt bớt việc mới tốn phí/online. Không bật được tính năng chưa cấu hình, không bỏ qua đăng nhập, quyền sở hữu, đồng ý hay xác nhận của người dùng. Dọn dẹp, xem trạng thái, xóa dữ liệu luôn hoạt động.</p>
    {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind}>{message.text}</p>}
    <div className="table-wrap"><table>
      <thead><tr><th>Tính năng</th><th>Cờ</th><th>Hiệu lực</th><th>Thay đổi gần nhất</th>{canWrite && <th></th>}</tr></thead>
      <tbody>{flags.map(flag => <tr key={flag.key}>
        <td><strong>{flag.label}</strong><br /><span className="muted small">{flag.description}</span></td>
        <td><span className={flag.enabled ? 'pill on' : 'pill off'}>{flag.enabled ? 'Bật' : 'Tắt'}</span><br /><span className="muted small">rev {flag.revision}</span></td>
        <td className="small">{effectiveLabel(gates[flag.key])}</td>
        <td className="small">{flag.updatedAt ? <>{new Date(flag.updatedAt).toLocaleString('vi-VN')}<br /><span className="muted">{flag.reason}</span></> : <span className="muted">Mặc định</span>}</td>
        {canWrite && <td>{editing?.key === flag.key
          ? <form className="inline-form" onSubmit={event => { event.preventDefault(); void save(flag); }}>
            <label>Lý do {editing.enabled ? 'bật' : 'tắt'}
              <input value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={300} required autoFocus disabled={busy} />
            </label>
            <div className="row"><button type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(null); setReason(''); }}>Hủy</button></div>
          </form>
          : <button type="button" className={flag.enabled ? 'danger' : ''} onClick={() => { setEditing({ key: flag.key, enabled: !flag.enabled }); setReason(''); setMessage(null); }}>
            {flag.enabled ? 'Tắt' : 'Bật lại'}
          </button>}</td>}
      </tr>)}</tbody>
    </table></div>
  </section>;
}
