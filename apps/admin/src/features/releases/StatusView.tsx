import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage, type AdminClient, type AiUsageDay, type ProviderGateStatus, type AdminStatus, type CalendarLimits } from '../../api/client';
import { Badge, Empty, ErrorNotice, Icon, Loading, Modal, PageHeading } from '../../shared/Ui';
import { ZaloPanel } from './ZaloPanel';
import { useRemote } from '../../shared/useRemote';

const JOB_LABELS: Record<string, string> = { uploading: 'Đang tải lên', waiting_handler: 'Chờ xử lý', dispatch_pending: 'Chờ gửi', queued: 'Trong hàng đợi', processing: 'Đang xử lý', succeeded: 'Thành công', failed: 'Lỗi', cancelled: 'Đã hủy', deletion_pending: 'Chờ xóa', deleted: 'Đã xóa', expired: 'Hết hạn' };
const PUSH_LABELS: Record<string, string> = { retry: 'Chờ thử lại', sent: 'Đã gửi', skipped: 'Bỏ qua', failed: 'Lỗi', stale: 'Quá hạn', unknown: 'Không rõ', sending: 'Đang gửi', pending: 'Chờ gửi' };
export const formatCount = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('vi-VN');
export function gateLabel(gate: ProviderGateStatus): string {
  if (!gate.shared) return 'Không đọc được trạng thái dùng chung (Redis)';
  if (!gate.blocked) return 'Đang mở';
  return (gate.reason === 'QUOTA_EXHAUSTED' ? 'Hết quota' : 'Tạm dừng do 429') + (gate.retryAt ? ` đến ${new Date(gate.retryAt).toLocaleString('vi-VN')}` : ', chưa biết giờ mở lại');
}
export function usageErrors(row: AiUsageDay): string { return Object.entries(row.errors).filter(([, count]) => count > 0).sort(([a], [b]) => a.localeCompare(b)).map(([code, count]) => `${code} ${count}`).join('; '); }
export function usageLatency(row: AiUsageDay): string { const sent = row.calls + row.embedBatches; return sent ? `${Math.round(row.latencyMsSum / sent).toLocaleString('vi-VN')} ms` : '—'; }
export function dailyCalls(rows: AiUsageDay[]) {
  const days = new Map<string, number>();
  for (const row of rows) days.set(row.date, (days.get(row.date) ?? 0) + row.calls);
  return [...days].sort(([a], [b]) => a.localeCompare(b));
}
function Panel({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: ReactNode; className?: string }) { return <section className={'panel ' + className}><div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></div>{children}</section>; }
function Bars({ values, labels }: { values: Record<string, number> | null; labels: Record<string, string> }) {
  if (!values) return <Empty title="Chưa đọc được số liệu" description="Nguồn dữ liệu tạm thời không khả dụng." icon="pulse" />;
  const entries = Object.entries(values).filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a), max = Math.max(1, ...Object.values(values));
  if (!entries.length) return <Empty title="Chưa có hoạt động" description="Các số liệu được ghi nhận sẽ xuất hiện ở đây." icon="pulse" />;
  return <dl className="bar-list">{entries.map(([key, count]) => <div key={key}><dt>{labels[key] ?? key}</dt><dd><span aria-hidden="true" className={'bar-track ' + (key === 'failed' ? 'negative' : '')}><span style={{ width: `${Math.max(0, count) / max * 100}%` }} /></span><strong>{formatCount(count)}</strong></dd></div>)}</dl>;
}
export function calendarSeries(value: CalendarLimits | undefined) {
  if (!value?.ok || !value.observedSince || !value.history) return null;
  return value.history.filter(row => row.date >= value.observedSince!.slice(0, 10)).map(row => ({ date: row.date, lens: row.lensRate + row.lensQuota, google: row.googleRate + row.googleQuota })).sort((a, b) => a.date.localeCompare(b.date));
}
export function CalendarRejections({ value }: { value: CalendarLimits | undefined }) {
  const rows = calendarSeries(value), max = Math.max(1, ...(rows ?? []).flatMap(row => [row.lens, row.google]));
  if (!rows?.length) return <p className="muted">Chưa có dữ liệu ghi nhận.</p>;
  if (!rows.some(row => row.lens || row.google)) return <p className="muted">Chưa ghi nhận lỗi giới hạn trong 7 ngày UTC.</p>;
  return <div className="rate-history"><h3>Lượt chặn / ngày UTC</h3><div className="chart-legend"><span className="legend-key lens" />Lens<span className="legend-key google" />Google</div><div className="grouped-bars" role="img" aria-label={rows.map(row => `${row.date}: Lens ${row.lens}, Google ${row.google}`).join('; ')}>{rows.map(row => <div className="grouped-row" key={row.date}><time>{row.date.slice(5)}</time><div className="grouped-pair"><div><span className="grouped-track"><span className="lens" style={{ width: `${row.lens / max * 100}%` }} /></span><strong>{row.lens}</strong></div><div><span className="grouped-track"><span className="google" style={{ width: `${row.google / max * 100}%` }} /></span><strong>{row.google}</strong></div></div></div>)}</div></div>;
}
export function RateLimitPanel({ value }: { value: CalendarLimits | undefined }) {
  const ready = !!value?.configured && value.ok;
  return <Panel title="Rate limit Calendar" className="calendar-panel"><Badge tone={!value ? 'warn' : !value.configured ? 'neutral' : !value.ok ? 'warn' : value.blocked ? 'danger' : 'ok'}>{!value ? 'Chưa có số liệu' : !value.configured ? 'Chưa cấu hình' : !value.ok ? 'Không đọc được' : value.blocked ? 'Đang giới hạn' : 'Còn budget dự án'}</Badge>
    <div className="rate-stats"><div><span>Đã dùng / 60 giây</span><strong>{ready ? formatCount(value?.used) : '—'} <small>/ {formatCount(value?.policy?.projectPerMinute)}</small></strong></div><div><span>Mỗi kết nối / phút</span><strong>{formatCount(value?.policy?.connectionPerMinute)}</strong></div></div>
    {ready && value?.policy && value.used != null && <progress aria-label="Budget Calendar đã dùng trong 60 giây" max={value.policy.projectPerMinute} value={value.used} />}
    <p className="muted small">Budget nội bộ Lens.</p>
    {ready && value?.blocked && <div className="notice warn">{value.quotaPaused ? 'Google quota đang tạm dừng.' : 'Budget dự án đang bận.'} {value.retryAt ? `Có thể thử lại từ ${new Date(value.retryAt).toLocaleString('vi-VN')}.` : 'Chưa rõ thời điểm mở lại.'}</div>}
    {ready && <CalendarRejections value={value} />}
    {ready && value?.observedSince && <details className="data-details"><summary>Chi tiết lỗi (7 ngày UTC)</summary><p className="small muted">Ghi nhận từ {new Date(value.observedSince).toLocaleDateString('vi-VN')}, có thể thiếu khi telemetry lỗi.</p><div className="table-wrap"><table><caption className="sr-only">Số lần bị chặn đã ghi nhận theo ngày và nguồn</caption><thead><tr><th>Ngày UTC</th><th>Lens rate</th><th>Lens quota</th><th>Google rate</th><th>Google quota</th></tr></thead><tbody>{value.history?.filter(row => row.date >= value.observedSince!.slice(0, 10)).map(row => <tr key={row.date}><td>{row.date}</td><td>{row.lensRate}</td><td>{row.lensQuota}</td><td>{row.googleRate}</td><td>{row.googleQuota}</td></tr>)}</tbody></table></div></details>}
  </Panel>;
}
export function StatusView({ client, canWrite = false }: { client: AdminClient; canWrite?: boolean }) {
  const { data: status, error, loading, reload, reloadFresh } = useRemote<AdminStatus>(client, '/v1/admin/status');
  const [paused, setPaused] = useState(false), [target, setTarget] = useState<ProviderGateStatus | null>(null);
  const [reason, setReason] = useState(''), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [actionError, setActionError] = useState(''), [success, setSuccess] = useState('');
  const writing = useRef(false);
  useEffect(() => { if (paused) return; const timer = setInterval(() => { void reload(); }, 15000); return () => clearInterval(timer); }, [paused, reload]);
  const resume = async () => {
    if (!target || writing.current || !confirmed || reason.trim().length < 5) return;
    writing.current = true; setBusy(true); setActionError('');
    try { await client.post(`/v1/admin/ai/providers/${encodeURIComponent(target.id)}/resume`, { reason: reason.trim() }); setTarget(null); setSuccess('Đã gửi yêu cầu mở lại provider và ghi audit.'); await reloadFresh(); }
    catch (cause) { setActionError(errorMessage(cause)); } finally { writing.current = false; setBusy(false); }
  };
  const usage = status?.ai.usage, days = dailyCalls(usage ?? []), max = Math.max(1, ...days.map(([, count]) => count));
  const total = (field: 'calls' | 'completed' | 'inputTokens' | 'outputTokens') => usage ? usage.reduce((sum, row) => sum + row[field], 0) : null;
  return <>
    <PageHeading title="Tình trạng hệ thống" actions={<><button type="button" className="secondary" aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? 'Tiếp tục cập nhật' : 'Tạm dừng'}</button><button type="button" disabled={loading} onClick={() => void reload()}><Icon name="refresh" />{loading && status ? 'Đang tải…' : 'Làm mới'}</button></>} />
    {error && <ErrorNotice retry={() => void reload()}>{error}{status ? ' Đang giữ số liệu lần tải thành công gần nhất.' : ''}</ErrorNotice>}
    {success && <div className="notice ok" role="status">{success}</div>}
    {!status ? !error && <Loading /> : <>
      <div className="kpi-grid"><article className="kpi featured"><p>Lượt gọi AI (7 ngày)</p><strong>{formatCount(total('calls'))}</strong></article><article className="kpi"><p>Hoàn tất (7 ngày)</p><strong>{formatCount(total('completed'))}</strong></article><article className="kpi"><p>Báo cáo chờ</p><strong>{status.reports.ok ? formatCount(status.reports.open) : '—'}</strong></article><article className="kpi"><p>Token vào / ra (7 ngày)</p><strong className="token-value">{formatCount(total('inputTokens'))}<span> / {formatCount(total('outputTokens'))}</span></strong></article></div>
      <div className="dashboard-grid"><Panel title="Sức khỏe dịch vụ"><div className="service-list"><div><span>API</span><Badge tone="ok">Đã kết nối</Badge></div><div><span>MongoDB <small>{status.database.ok ? formatCount(status.database.latencyMs) + ' ms' : 'Không đọc được độ trễ'}</small></span><Badge tone={status.database.ok ? 'ok' : 'danger'}>{status.database.ok ? 'Sẵn sàng' : 'Không khả dụng'}</Badge></div><div><span>Worker <small>{status.worker.heartbeatAgeMs == null ? 'Chưa có heartbeat' : `Heartbeat ${Math.round(status.worker.heartbeatAgeMs / 1000)} giây`}</small></span><Badge tone={!status.worker.configured ? 'neutral' : status.worker.ready ? 'ok' : 'danger'}>{!status.worker.configured ? 'Chưa cấu hình' : status.worker.ready ? 'Sẵn sàng' : 'Cần kiểm tra'}</Badge></div></div><details className="release-details"><summary>Phiên bản</summary><p className="small muted">Khởi động {new Date(status.release.apiStartedAt).toLocaleString('vi-VN')}</p><code>Node {status.release.node}</code><code>{status.release.image ?? 'Chưa có mã image'}</code></details></Panel>
      <Panel title="Hoạt động AI" subtitle="7 ngày UTC"><div className="chart-legend"><span className="legend-dot" />Lượt gọi</div>{usage == null ? <Empty title="Chưa đọc được AI usage" description="Kiểm tra cấu hình hoặc thử làm mới." icon="pulse" /> : !days.length ? <Empty title="Chưa có lượt gọi AI" description="Biểu đồ sẽ hiện khi có dữ liệu được ghi nhận." icon="pulse" /> : <div className="daily-chart" role="img" aria-label={days.map(([date, n]) => `${date}: ${n} lượt`).join('; ')}>{days.map(([date, n]) => <div className="daily-column" key={date}><strong>{formatCount(n)}</strong><div className="daily-track"><span style={{ height: `${n / max * 100}%` }} /></div><span>{date.slice(5)}</span></div>)}</div>}</Panel></div>
      <div className="dashboard-grid"><RateLimitPanel value={status.rateLimits?.calendar} /><Panel title="AI provider">{!status.ai.gate?.length ? <Empty title="Chưa có trạng thái provider" description="AI chưa cấu hình hoặc không đọc được trạng thái giới hạn." icon="pulse" /> : status.ai.gate.map(gate => <div className="provider-row" key={gate.id + gate.model}><div><div className="provider-title"><strong>{gate.id}</strong><span className="subtle-label">{gate.role === 'primary' ? 'CHÍNH' : 'DỰ PHÒNG'}</span></div><code>{gate.model}</code><p><Badge tone={!gate.shared ? 'warn' : gate.blocked ? 'danger' : 'ok'}>{gateLabel(gate)}</Badge></p></div>{canWrite && gate.shared && gate.blocked && <button type="button" className="secondary compact" onClick={() => { setTarget(gate); setReason(''); setConfirmed(false); setActionError(''); }}>Mở lại</button>}</div>)}</Panel></div>
      <ZaloPanel value={status.rateLimits?.zalo} client={client} canWrite={canWrite} onChanged={reloadFresh} />
      <div className="dashboard-grid"><Panel title="Tác vụ cloud" subtitle="Bản ghi hiện có"><Bars values={status.jobs.ok ? status.jobs.byState : null} labels={JOB_LABELS} /></Panel><Panel title="Thông báo tác vụ (FCM)" subtitle="24 giờ qua"><Bars values={status.push.ok ? status.push.last24h : null} labels={PUSH_LABELS} /></Panel></div>
      <div className="dashboard-grid"><Panel title="Tài liệu RAG"><dl className="mini-stats"><div><dt>Đang hoạt động</dt><dd>{status.rag?.ok ? formatCount(status.rag.live) : '—'}</dd></div><div><dt>Hết hạn chờ dọn</dt><dd>{status.rag?.ok ? formatCount(status.rag.expiredPendingCleanup) : '—'}</dd></div></dl></Panel><Panel title="Dọn dữ liệu tài khoản"><dl className="mini-stats"><div><dt>Đang chờ</dt><dd>{status.accountCleanup?.ok ? formatCount(status.accountCleanup.pending) : '—'}</dd></div><div><dt>Cần kiểm tra</dt><dd>{status.accountCleanup?.ok ? formatCount(status.accountCleanup.attention) : '—'}</dd></div></dl></Panel></div>
      <Panel title="AI usage" subtitle="7 ngày UTC theo provider / model">{usage?.length ? <div className="table-wrap"><table><thead><tr><th>Ngày UTC</th><th>Provider / model</th><th>Hoàn tất / gọi</th><th>Token vào / ra</th><th>Thiếu token</th><th>Embedding lô / đoạn</th><th>TB thời gian</th><th>Lỗi đã ghi nhận</th></tr></thead><tbody>{usage.map(row => <tr key={row.date + row.provider + row.model}><td>{row.date}</td><td><strong>{row.provider}</strong><code>{row.model}</code></td><td>{row.completed} / {row.calls}</td><td>{formatCount(row.inputTokens)} / {formatCount(row.outputTokens)}</td><td>{row.usageMissing}</td><td>{row.embedBatches} / {row.embedTexts}</td><td>{usageLatency(row)}</td><td className="wrap-cell">{usageErrors(row) || '—'}</td></tr>)}</tbody></table></div> : <Empty title={usage == null ? 'Số liệu chưa khả dụng' : 'Chưa có dữ liệu AI'} description="Các chỉ số và lỗi provider sẽ xuất hiện khi được ghi nhận." icon="audit" />}</Panel>
    </>}
    {target && <Modal title={'Mở lại ' + target.id} busy={busy} onClose={() => setTarget(null)}><form onSubmit={event => { event.preventDefault(); void resume(); }}><p>Thao tác áp dụng cho mọi tiến trình và được ghi audit.</p><label className="check-label"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} required />Đã kiểm tra quota được khôi phục ở nhà cung cấp</label><label>Lý do<input autoFocus value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={200} required disabled={busy} placeholder="Lý do mở lại provider" /></label>{actionError && <ErrorNotice>{actionError}</ErrorNotice>}<div className="dialog-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setTarget(null)}>Hủy</button><button type="submit" disabled={busy || !confirmed || reason.trim().length < 5}>{busy ? 'Đang gửi…' : 'Xác nhận mở lại'}</button></div></form></Modal>}
  </>;
}
