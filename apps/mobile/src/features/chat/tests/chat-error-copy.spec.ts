import { chatErrorLabel } from '../services/chat-error-copy';

const en = (english: string) => english;
const vi = (_english: string, vietnamese: string) => vietnamese;

// Codes the backend can return (admission, HTTP mapping, provider-neutral stream errors, RAG) and
// the client's own stream/timeout codes. Keep in sync with chat.api.ts, chat-admission.ts,
// ai-provider.error.ts and chat.service.ts.
const KNOWN = [
  'CHAT_RATE_LIMITED', 'RATE_LIMITED', 'COOLDOWN', 'CHAT_BUSY', 'CHAT_DAILY_LIMIT', 'QUOTA_EXHAUSTED', 'BUDGET_EXCEEDED',
  'AUTH_REQUIRED', 'SESSION_CHANGED', 'CONSENT_REQUIRED', 'PROMPT_TOO_LONG', 'HISTORY_LIMIT', 'LOCAL_HISTORY_LIMIT',
  'ANSWER_TOO_LONG', 'TOO_MANY_TOOL_CALLS', 'SAFETY_BLOCKED', 'RAG_INDEX_EXPIRED', 'RAG_INDEX_NOT_FOUND', 'RAG_INDEX_STALE',
  'RAG_UNAVAILABLE', 'NOT_CONFIGURED', 'NOT_ELIGIBLE', 'CHAT_UNAVAILABLE', 'UNAVAILABLE', 'STREAM_INTERRUPTED', 'STREAM_FAILED',
  'PROCESS_INTERRUPTED', 'TIMEOUT', 'FIRST_RESPONSE_TIMEOUT', 'TOTAL_TIMEOUT', 'STREAM_IDLE_TIMEOUT', 'REQUEST_IN_PROGRESS',
  'REQUEST_REPLAYED', 'RETRY_LIMIT', 'REQUEST_CONFLICT', 'INVALID_STREAM', 'INVALID_OUTPUT',
];

describe('chat error copy', () => {
  it('explains every known code in English and Vietnamese without exposing the code', () => {
    for (const code of KNOWN) {
      const english = chatErrorLabel(code, en), vietnamese = chatErrorLabel(code, vi);
      expect({ code, english: !!english, vietnamese: !!vietnamese }).toEqual({ code, english: true, vietnamese: true });
      expect(english).not.toBe(vietnamese);
      expect(english).not.toContain(code);
    }
  });

  it('separates waiting a minute, waiting until tomorrow and signing in again', () => {
    expect(chatErrorLabel('CHAT_RATE_LIMITED', en)).toContain('Wait a minute');
    expect(chatErrorLabel('CHAT_DAILY_LIMIT', en)).toContain('tomorrow');
    expect(chatErrorLabel('BUDGET_EXCEEDED', vi)).toContain('ngày mai');
    expect(chatErrorLabel('AUTH_REQUIRED', vi)).toContain('Đăng nhập lại');
    expect(chatErrorLabel('RAG_INDEX_EXPIRED', vi)).toContain('chuẩn bị lại tài liệu');
  });

  it('returns null for unknown or missing codes so callers keep generic copy', () => {
    expect(chatErrorLabel(undefined, en)).toBeNull();
    expect(chatErrorLabel('SOMETHING_NEW', en)).toBeNull();
  });
});
