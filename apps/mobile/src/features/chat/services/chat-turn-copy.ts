import type { ChatTurn } from '../types/chat.types';

type Translate = (...copy: readonly string[]) => string;

const STATUS_COPY: Record<ChatTurn['status'], readonly [string, string]> = {
  queued: ['Waiting to send', 'Đang chờ gửi'],
  streaming: ['Answering…', 'Đang trả lời…'],
  complete: ['Done', 'Hoàn tất'],
  interrupted: ['Partial reply', 'Câu trả lời bị gián đoạn'],
  cancelled: ['Cancelled', 'Đã hủy'],
  failed: ['Failed', 'Lỗi'],
};

export function turnStatusLabel(status: ChatTurn['status'], t: Translate): string {
  return t(...STATUS_COPY[status]);
}

/** Turns the user may copy back into the composer to ask again (BR-08: never resent automatically). */
export function canAskAgain(status: ChatTurn['status']): boolean {
  return status === 'failed' || status === 'interrupted' || status === 'cancelled';
}

/** Turns with a finished or partial answer that may be reported. */
export function canReport(status: ChatTurn['status']): boolean {
  return status === 'complete' || status === 'interrupted';
}

export function proposalLabel(name: string, t: Translate): string {
  if (name === 'propose_calendar_draft') return t('Review calendar draft', 'Xem bản nháp lịch');
  return t('Review suggestion', 'Xem đề xuất');
}

export function proposalErrorLabel(cause: unknown, t: Translate): string {
  const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  if (code === 'CALENDAR_DRAFT_INVALID') return t('The event is missing a title, date or time.', 'Đề xuất lịch thiếu tiêu đề, ngày hoặc giờ.');
  if (code === 'CALENDAR_SESSION_CHANGED') return t('Session changed. Open it again.', 'Phiên đã đổi, hãy mở lại.');
  return t('This suggestion is not supported.', 'Chưa hỗ trợ đề xuất này.');
}
