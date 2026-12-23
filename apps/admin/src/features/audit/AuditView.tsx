import { useState } from 'react';
import type { AdminClient, AuditItem } from '../../api/client';
import { Empty, ErrorNotice, Icon, Loading, PageHeading } from '../../shared/Ui';
import { usePages } from '../../shared/useRemote';
const ACTIONS: Record<string, string> = { 'flag.update': 'Đổi cờ tính năng', 'report.triage': 'Xử lý báo cáo', 'role.update': 'Đổi vai trò (CLI)', 'ai.resume': 'Mở lại AI provider', 'zalo.retry': 'Thử gửi lại Zalo bot', 'mfa.enable': 'Bật MFA (cũ)', 'mfa.reset': 'Reset MFA (cũ)', 'mfa.lock': 'Khóa mã MFA (cũ)' };
export function AuditView({ client }: { client: AdminClient }) {
  const page = usePages<AuditItem>(client, '/v1/admin/audit'), [search, setSearch] = useState('');
  const items = page.items.filter(item => [item.action, ACTIONS[item.action], item.target, item.actorId, item.reason].join(' ').toLocaleLowerCase('vi').includes(search.toLocaleLowerCase('vi')));
  return <><PageHeading title="Nhật ký audit" actions={<button type="button" className="secondary" disabled={page.loading} onClick={() => void page.reload()}><Icon name="refresh" />Làm mới</button>} />
    <section className="panel"><div className="list-toolbar"><label className="search-field"><Icon name="search" /><span className="sr-only">Tìm trong nhật ký đã tải</span><input placeholder="Tìm nhật ký đã tải…" value={search} onChange={event => setSearch(event.target.value)} /></label></div>
    {page.error && <ErrorNotice retry={() => void page.reload()}>{page.error}</ErrorNotice>}
    {page.loading && !page.data ? <Loading /> : !items.length && !page.error ? <Empty title={search ? 'Không có bản ghi phù hợp' : 'Chưa có thay đổi'} description={search ? 'Thử từ khóa khác hoặc tải thêm.' : ''} /> : <ol className="audit-list">{items.map(item => <li key={item.id}><div className="audit-body"><div className="audit-heading"><h3>{ACTIONS[item.action] ?? item.action}</h3><time>{new Date(item.at).toLocaleString('vi-VN')}</time></div><div className="audit-meta"><code>{item.target}</code></div><p>{item.reason || '—'}</p><details><summary>Chi tiết thay đổi</summary><dl className="audit-details"><div><dt>Người thực hiện</dt><dd><code>{item.actorId}</code></dd></div><div><dt>Trước</dt><dd><pre>{JSON.stringify(item.before, null, 2)}</pre></dd></div><div><dt>Sau</dt><dd><pre>{JSON.stringify(item.after, null, 2)}</pre></dd></div></dl></details></div></li>)}</ol>}
    {page.moreError && <ErrorNotice retry={() => void page.more()}>{page.moreError}</ErrorNotice>}{page.next && <div className="pagination"><span>Nhật ký được tải theo từng trang</span><button type="button" className="secondary" disabled={page.moreBusy || page.loading} onClick={() => void page.more()}>{page.moreBusy ? 'Đang tải…' : 'Tải thêm'}</button></div>}</section>
  </>;
}
