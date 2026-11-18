type Translate = (...copy: readonly string[]) => string;

/**
 * Explains a stored chat error code (client ChatError, server admission/HTTP or provider-neutral
 * stream code). Returns null for unknown codes so callers keep their generic copy. Never shows the
 * raw code or provider text. Retry advice mirrors the server's retryable classes; nothing here
 * retries automatically (BR-08).
 */
export function chatErrorLabel(code: string | undefined, t: Translate): string | null {
  switch (code) {
    case 'CHAT_RATE_LIMITED': case 'RATE_LIMITED': case 'COOLDOWN': case 'CHAT_BUSY':
      return t('Too many requests right now. Wait a minute, then send again.', 'Đang gửi quá nhiều yêu cầu. Đợi khoảng một phút rồi gửi lại.');
    case 'CHAT_DAILY_LIMIT': case 'QUOTA_EXHAUSTED': case 'BUDGET_EXCEEDED':
      return t('Today’s AI limit is used up. Your question is saved; try again tomorrow.', 'Đã dùng hết lượt AI hôm nay. Câu hỏi vẫn được lưu, hãy thử lại vào ngày mai.');
    case 'AUTH_REQUIRED': case 'SESSION_CHANGED':
      return t('Your session ended. Sign in again, then resend.', 'Phiên đăng nhập đã hết. Đăng nhập lại rồi gửi lại.');
    case 'CONSENT_REQUIRED':
      return t('Review and agree to send this question first.', 'Hãy xem lại và đồng ý gửi câu hỏi này trước.');
    case 'PROMPT_TOO_LONG': case 'HISTORY_LIMIT': case 'LOCAL_HISTORY_LIMIT':
      return t('The question or conversation is too long. Start a new conversation or shorten it.', 'Câu hỏi hoặc cuộc trò chuyện quá dài. Hãy rút gọn hoặc tạo cuộc trò chuyện mới.');
    case 'ANSWER_TOO_LONG': case 'TOO_MANY_TOOL_CALLS':
      return t('The answer was too long and was stopped. Ask a narrower question.', 'Câu trả lời quá dài nên đã dừng. Hãy hỏi cụ thể hơn.');
    case 'SAFETY_BLOCKED':
      return t('The AI provider declined this request. Rephrase it without sensitive content.', 'Nhà cung cấp AI từ chối yêu cầu này. Hãy diễn đạt lại, tránh nội dung nhạy cảm.');
    case 'RAG_INDEX_EXPIRED': case 'RAG_INDEX_NOT_FOUND': case 'RAG_INDEX_STALE':
      return t('The document index expired or changed. Prepare the document again in Documents.', 'Chỉ mục tài liệu đã hết hạn hoặc thay đổi. Hãy chuẩn bị lại tài liệu trong mục Tài liệu.');
    case 'RAG_UNAVAILABLE':
      return t('Document answers are not available right now.', 'Hiện chưa hỏi đáp theo tài liệu được.');
    case 'NOT_CONFIGURED': case 'NOT_ELIGIBLE': case 'CHAT_UNAVAILABLE': case 'UNAVAILABLE':
      return t('AI chat is unavailable right now. Your question is saved.', 'Chat AI tạm thời chưa dùng được. Câu hỏi vẫn được lưu.');
    case 'STREAM_INTERRUPTED': case 'STREAM_FAILED': case 'PROCESS_INTERRUPTED': case 'TIMEOUT':
    case 'FIRST_RESPONSE_TIMEOUT': case 'TOTAL_TIMEOUT': case 'STREAM_IDLE_TIMEOUT':
      return t('The connection dropped before the answer finished. Any part already received is kept; send again if needed.', 'Kết nối bị ngắt trước khi trả lời xong. Phần đã nhận (nếu có) được giữ lại, gửi lại nếu cần.');
    case 'REQUEST_IN_PROGRESS': case 'REQUEST_REPLAYED': case 'RETRY_LIMIT': case 'REQUEST_CONFLICT':
      return t('This question was already sent. Ask it again as a new message if you need another answer.', 'Câu hỏi này đã được gửi. Nếu cần câu trả lời khác, hãy gửi thành tin nhắn mới.');
    case 'FORBIDDEN':
      return t('This account is not allowed to use AI chat.', 'Tài khoản này chưa được phép dùng chat AI.');
    case 'CHAT_REJECTED':
      return t('The server rejected this request. Edit the question, then send again.', 'Máy chủ từ chối yêu cầu này. Hãy sửa câu hỏi rồi gửi lại.');
    case 'INVALID_STREAM': case 'INVALID_OUTPUT':
      return t('The answer could not be read. Send again.', 'Không đọc được câu trả lời. Hãy gửi lại.');
    default:
      return null;
  }
}
