import { useEffect, useState } from 'react';
import { errorMessage, type AdminClient, type AdminStatus } from '../../api/client';

const JOB_LABELS: Record<string, string> = { uploading: 'Đang tải lên', waiting_handler: 'Chờ bộ xử lý', dispatch_pending: 'Chờ gửi', queued: 'Trong hàng đợi',
  processing: 'Đang xử lý', succeeded: 'Thành công', failed: 'Lỗi', cancelled: 'Đã hủy', deletion_pending: 'Chờ xóa', deleted: 'Đã xóa', expired: 'Hết hạn' };
const PUSH_LABELS: Record<string, string> = { sent: 'Đã gửi', skipped: 'Bỏ qua', failed: 'Lỗi', stale: 'Quá hạn', unknown: 'Không rõ', sending: 'Đang gửi', pending: 'Chờ gửi' };

/** Read-only. Releases/rollback are CD jobs on the host, never buttons here (BR-23). */
export function StatusView({ client }: { client: AdminClient }) {
  const [status, setStatus] = useState<AdminStatus | null>(null), [error, setError] = useState('');
  const load = () => client.get<AdminStatus>('/v1/admin/status').then(value => { setStatus(value); setError(''); }).catch(cause => setError(errorMessage(cause)));
  useEffect(() => { void load(); const timer = setInterval(() => { void load(); }, 15_000); return () => clearInterval(timer); }, []);
  if (!status) return <section><h2>Tình trạng hệ thống</h2>{error ? <p role="alert" className="error">{error}</p> : <p>Đang tải…</p>}</section>;
  const health = (ok: boolean, text: string) => <span className={ok ? 'pill on' : 'pill off'}>{text}</span>;
  return <section>
    <h2>Tình trạng hệ thống</h2>
    {error && <p role="alert" className="error">{error} (đang hiển thị số liệu lần trước)</p>}
    <p className="muted small">Cập nhật {new Date(status.generatedAt).toLocaleString('vi-VN')} · tự làm mới 15 giây</p>
    <div className="cards">
      <article><h3>API</h3><p>{health(true, 'Đang chạy')}</p><p className="small">Từ {new Date(status.release.apiStartedAt).toLocaleString('vi-VN')} · Node {status.release.node}</p>
        <p className="small mono">{status.release.image ?? 'Chưa gắn LENS_RELEASE_IMAGE'}</p></article>
      <article><h3>MongoDB</h3><p>{health(status.database.ok, status.database.ok ? `OK · ${status.database.latencyMs} ms` : 'Lỗi')}</p></article>
      <article><h3>Worker</h3><p>{!status.worker.configured ? health(false, 'Chưa cấu hình Redis') : health(status.worker.ready, status.worker.ready ? 'Sẵn sàng' : 'Không sẵn sàng')}</p>
        <p className="small">{status.worker.heartbeatAgeMs !== null ? `Heartbeat ${Math.round(status.worker.heartbeatAgeMs / 1000)} giây trước` : 'Không có heartbeat'}</p></article>
      <article><h3>Báo cáo AI chờ xử lý</h3><p className="big">{status.reports.open ?? '—'}</p></article>
      <article><h3>AI provider</h3><p className="mono">{status.ai.provider ?? 'Chưa cấu hình'}</p></article>
    </div>
    <h3>Tác vụ cloud theo trạng thái (bản ghi còn giữ)</h3>
    {status.jobs.byState ? <dl className="counts">{Object.entries(status.jobs.byState).map(([state, count]) =>
      <div key={state}><dt>{JOB_LABELS[state] ?? state}</dt><dd>{count}</dd></div>)}</dl> : <p className="error">Không đọc được.</p>}
    <h3>Thông báo "kết quả sẵn sàng" 24 giờ qua</h3>
    {status.push.last24h ? Object.keys(status.push.last24h).length ? <dl className="counts">{Object.entries(status.push.last24h).map(([state, count]) =>
      <div key={state}><dt>{PUSH_LABELS[state] ?? state}</dt><dd>{count}</dd></div>)}</dl> : <p className="muted">Chưa có tác vụ hoàn tất.</p> : <p className="error">Không đọc được.</p>}
  </section>;
}
