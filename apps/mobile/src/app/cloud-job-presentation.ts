import type { CloudReference } from '../features/document-jobs/cloud-job-runtime';
import { parseJobDiagnostic } from '../features/document-jobs/job-diagnostic';
type Translate = (en: string, vi: string) => string;
export const pendingCloudJob = (ref: CloudReference) => ref.deleteRequested || !ref.snapshot ||
  !['succeeded', 'failed', 'cancelled', 'deleted', 'expired'].includes(ref.snapshot.state);
export function newestCloudJobs(refs: CloudReference[]) {
  return [...refs].sort((a, b) => Date.parse(b.manifest.referenceTime) - Date.parse(a.manifest.referenceTime) || a.requestId.localeCompare(b.requestId));
}
export function cloudJobPresentation(ref: CloudReference, t: Translate) {
  const purpose = ref.manifest.purpose === 'calendar-draft' ? t('Calendar proposals', 'Bản nháp lịch')
    : ref.manifest.purpose === 'rag-index' ? t('Document questions', 'Hỏi đáp tài liệu') : t('Document processing', 'Xử lý tài liệu');
  const state = ref.snapshot?.state;
  const labels: Record<string, string> = {
    uploading: t('Uploading', 'Đang tải lên'), waiting_handler: t('Waiting for processing', 'Đang chờ xử lý'),
    dispatch_pending: t('Waiting for processing', 'Đang chờ xử lý'), queued: t('Queued', 'Đang chờ xử lý'),
    processing: t('Processing', 'Đang xử lý'), succeeded: t('Completed', 'Đã hoàn tất'), failed: t('Could not complete', 'Chưa xử lý được'),
    cancel_requested: t('Cancellation pending', 'Đang chờ hủy'), cancelled: t('Cancelled', 'Đã hủy'),
    deletion_pending: t('Deletion pending', 'Đang chờ xóa'), deleted: t('Deleted', 'Đã xóa'), expired: t('Result expired', 'Kết quả đã hết hạn'),
  };
  const deleting = ref.deleteRequested || state === 'deletion_pending';
  const status = deleting ? t('Deletion pending', 'Đang chờ xóa') : state ? labels[state] ?? t('Status unavailable', 'Chưa rõ trạng thái')
    : t('Confirming receipt', 'Đang kiểm tra yêu cầu');
  let detail = '';
  if (state === 'failed' && !deleting) {
    const code = parseJobDiagnostic(ref.snapshot?.diagnostic)?.code;
    detail = code && ['AI_NOT_CONFIGURED', 'AI_AUTH_REQUIRED', 'AI_NOT_ELIGIBLE', 'PROVIDER_CONSENT_CHANGED'].includes(code)
      ? t('The processing service is not ready. Your local document is safe.', 'Dịch vụ xử lý chưa sẵn sàng. Tài liệu trên máy vẫn được giữ.')
      : code && ['AI_RATE_LIMITED', 'AI_QUOTA_EXHAUSTED', 'AI_COOLDOWN', 'AI_BUDGET_EXCEEDED'].includes(code)
        ? t('The service limit was reached. Check again later.', 'Dịch vụ đã chạm giới hạn. Hãy kiểm tra lại sau.')
        : t('This request did not complete. No calendar event was saved.', 'Yêu cầu này chưa hoàn tất. Chưa lưu sự kiện lịch nào.');
  }
  if (deleting) detail = t('Waiting for server confirmation. Local documents and events are kept.', 'Đang chờ server xác nhận. Tài liệu trên máy và sự kiện lịch được giữ nguyên.');
  if (!ref.snapshot && !deleting) detail = t('Checking the existing request; nothing is sent again.', 'Đang tra yêu cầu cũ; không gửi lại nội dung.');
  const value = ref.snapshot?.progress;
  const progress = !deleting && ['processing', 'uploading'].includes(state ?? '') && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1 ? value : null;
  return { purpose, status, detail, progress, deleting, active: pendingCloudJob(ref),
    tone: state === 'failed' ? 'error' as const : state === 'succeeded' && !deleting ? 'success' as const : 'neutral' as const,
    canReview: !deleting && state === 'succeeded' && ref.manifest.purpose === 'calendar-draft' };
}
