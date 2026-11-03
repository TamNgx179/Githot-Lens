import type { Flag } from '../../api/client';

export type FlagChange = { key: string; body: { enabled: boolean; expectedRevision: number; reason: string } };

/**
 * A change always carries the revision the operator saw (409 instead of overwriting someone else)
 * and a reason for the audit trail. Returns an error string instead of sending an invalid request.
 */
export function planFlagChange(flag: Flag, enabled: boolean, reason: string): FlagChange | { error: string } {
  const note = reason.trim();
  if (flag.enabled === enabled) return { error: 'Giá trị không đổi.' };
  if (note.length < 5 || note.length > 300) return { error: 'Nhập lý do 5–300 ký tự (không dán nội dung người dùng).' };
  return { key: flag.key, body: { enabled, expectedRevision: flag.revision, reason: note } };
}

/** Effective state shown next to the toggle: an admin flag cannot enable an unconfigured feature. */
export function effectiveLabel(gate: { configured: boolean; flag: boolean } | undefined): string {
  if (!gate) return 'Không rõ';
  if (!gate.configured) return 'Chưa cấu hình (env) — tắt';
  return gate.flag ? 'Đang bật' : 'Đã tắt bằng cờ';
}
