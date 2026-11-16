import { useEffect, useState } from 'react';
import { errorMessage, type AdminClient, type AuditItem, type Page } from '../../api/client';

const ACTIONS: Record<string, string> = { 'flag.update': 'Đổi cờ', 'report.triage': 'Xử lý báo cáo', 'role.update': 'Đổi vai trò (CLI)', 'ai.resume': 'Mở lại AI provider' };
const describe = (value: Record<string, unknown>) => Object.entries(value).map(([key, item]) => `${key}=${String(item)}`).join(', ');

/** Metadata-only trail (who/what/when/why); never user content. */
export function AuditView({ client }: { client: AdminClient }) {
  const [items, setItems] = useState<AuditItem[]>([]), [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const load = async (cursor?: string) => {
    setLoading(true);
    try {
      const page = await client.get<Page<AuditItem>>('/v1/admin/audit' + (cursor ? `?before=${encodeURIComponent(cursor)}` : ''));
      setItems(previous => cursor ? [...previous, ...page.items] : page.items); setNext(page.next); setError('');
    } catch (cause) { setError(errorMessage(cause)); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  return <section>
    <h2>Nhật ký audit</h2>
    {error && <p role="alert" className="error">{error}</p>}
    {!loading && !items.length && !error && <p className="muted">Chưa có thay đổi nào.</p>}
    {!!items.length && <div className="table-wrap"><table>
      <thead><tr><th>Thời điểm</th><th>Người thực hiện</th><th>Hành động</th><th>Đối tượng</th><th>Trước → Sau</th><th>Lý do</th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td className="small">{new Date(item.at).toLocaleString('vi-VN')}</td><td className="mono small">{item.actorId}</td>
        <td>{ACTIONS[item.action] ?? item.action}</td><td className="mono small">{item.target}</td>
        <td className="small">{describe(item.before)} → {describe(item.after)}</td><td className="small">{item.reason}</td>
      </tr>)}</tbody>
    </table></div>}
    {next && <button type="button" className="secondary" disabled={loading} onClick={() => void load(next)}>{loading ? 'Đang tải…' : 'Tải thêm'}</button>}
  </section>;
}
