import { useEffect, useState } from 'react';
import { errorMessage, type AdminClient, type AdminStatus, type AiUsageDay, type ProviderGateStatus } from '../../api/client';

const JOB_LABELS: Record<string, string> = { uploading: 'Đang tải lên', waiting_handler: 'Chờ bộ xử lý', dispatch_pending: 'Chờ gửi', queued: 'Trong hàng đợi',
  processing: 'Đang xử lý', succeeded: 'Thành công', failed: 'Lỗi', cancelled: 'Đã hủy', deletion_pending: 'Chờ xóa', deleted: 'Đã xóa', expired: 'Hết hạn' };
const PUSH_LABELS: Record<string, string> = { retry: 'Chờ thử lại', sent: 'Đã gửi', skipped: 'Bỏ qua', failed: 'Lỗi', stale: 'Quá hạn', unknown: 'Không rõ', sending: 'Đang gửi', pending: 'Chờ gửi' };

/** One line per provider: open, cooling down (429) or paused (quota). Never shows keys or provider messages. */
export function gateLabel(gate: ProviderGateStatus): string {
  if (!gate.shared) return 'Không đọc được trạng thái dùng chung (Redis)';
  if (!gate.blocked) return 'Đang mở';
  const until = gate.retryAt ? ` đến ${new Date(gate.retryAt).toLocaleString('vi-VN')}` : ', chưa biết giờ mở lại';
  return (gate.reason === 'QUOTA_EXHAUSTED' ? 'Hết quota' : 'Tạm dừng do 429') + until;
}

/** "TIMEOUT 2 · RATE_LIMITED 1"; empty when no call failed. */
export function usageErrors(row: AiUsageDay): string {
  return Object.entries(row.errors).filter(([, count]) => count > 0).sort(([a], [b]) => a.localeCompare(b)).map(([code, count]) => `${code} ${count}`).join(' · ');
}

/** Mean latency of calls that reached the provider; '—' when none did. */
export function usageLatency(row: AiUsageDay): string {
  const sent = row.calls + row.embedBatches;
  return sent ? `${Math.round(row.latencyMsSum / sent).toLocaleString('vi-VN')} ms` : '—';
}

/** Releases/rollback are CD jobs on the host, never buttons here (BR-23). The only action is resuming a paused AI provider. */
export function StatusView({ client, canWrite = false }: { client: AdminClient; canWrite?: boolean }) {
  const [status, setStatus] = useState<AdminStatus | null>(null), [error, setError] = useState('');
  const load = () => client.get<AdminStatus>('/v1/admin/status').then(value => { setStatus(value); setError(''); }).catch(cause => setError(errorMessage(cause)));
  useEffect(() => { void load(); const timer = setInterval(() => { void load(); }, 15_000); return () => clearInterval(timer); }, []);
  const resume = async (gate: ProviderGateStatus) => {
    const reason = window.prompt(`Mở lại ${gate.id} (${gate.model}) cho mọi tiến trình? Chỉ làm khi quota đã có lại ở provider. Nhập lý do (5–200 ký tự):`);
    if (reason === null) return;
    try { await client.post(`/v1/admin/ai/providers/${encodeURIComponent(gate.id)}/resume`, { reason }); await load(); }
    catch (cause) { setError(errorMessage(cause)); }
  };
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
      <article><h3>AI provider</h3><p className="mono">{status.ai.provider ?? 'Chưa cấu hình'}{status.ai.fallback ? ` → dự phòng ${status.ai.fallback}` : ''}</p>
        {(status.ai.gate ?? []).map(gate => <p key={`${gate.id}:${gate.model}`} className="small">
          <span className={gate.blocked || !gate.shared ? 'pill off' : 'pill on'}>{gate.id}</span> {gateLabel(gate)}
          {canWrite && gate.blocked && <> <button type="button" onClick={() => { void resume(gate); }}>Mở lại</button></>}</p>)}</article>
      <article><h3>Chỉ mục tài liệu (RAG)</h3><p className="big">{status.rag?.live ?? '—'}</p>
        <p className="small">Hết hạn chờ dọn: {status.rag?.expiredPendingCleanup ?? '—'}</p></article>
    </div>
    <h3>Sử dụng AI 7 ngày (UTC, chỉ số đếm)</h3>
    {status.ai.usage === undefined || status.ai.usage === null ? <p className="muted">Không đọc được hoặc AI chưa cấu hình.</p>
      : status.ai.usage.length ? <table className="small"><thead><tr><th>Ngày</th><th>Provider/model</th><th>Lượt gọi</th><th>Token vào/ra</th>
        <th>Thiếu số token</th><th>Embedding (lô/đoạn)</th><th>TB thời gian</th><th>Lỗi</th></tr></thead>
        <tbody>{status.ai.usage.map(row => <tr key={`${row.date}:${row.provider}:${row.model}`}><td>{row.date}</td><td className="mono">{row.provider}/{row.model}</td>
          <td>{row.completed}/{row.calls}</td><td>{row.inputTokens.toLocaleString('vi-VN')} / {row.outputTokens.toLocaleString('vi-VN')}</td>
          <td>{row.usageMissing}</td><td>{row.embedBatches}/{row.embedTexts}</td><td>{usageLatency(row)}</td><td>{usageErrors(row) || '—'}</td></tr>)}</tbody></table>
      : <p className="muted">Chưa có lượt gọi AI.</p>}
    <h3>Tác vụ cloud theo trạng thái (bản ghi còn giữ)</h3>
    {status.jobs.byState ? <dl className="counts">{Object.entries(status.jobs.byState).map(([state, count]) =>
      <div key={state}><dt>{JOB_LABELS[state] ?? state}</dt><dd>{count}</dd></div>)}</dl> : <p className="error">Không đọc được.</p>}
    <h3>Thông báo "kết quả sẵn sàng" 24 giờ qua</h3>
    {status.push.last24h ? Object.keys(status.push.last24h).length ? <dl className="counts">{Object.entries(status.push.last24h).map(([state, count]) =>
      <div key={state}><dt>{PUSH_LABELS[state] ?? state}</dt><dd>{count}</dd></div>)}</dl> : <p className="muted">Chưa có tác vụ hoàn tất.</p> : <p className="error">Không đọc được.</p>}
  </section>;
}
