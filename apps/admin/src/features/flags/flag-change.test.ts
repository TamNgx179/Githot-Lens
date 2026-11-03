import { describe, expect, it } from 'vitest';
import { effectiveLabel, planFlagChange } from './flag-change';

const flag = { key: 'chat', label: 'AI chat', description: '', enabled: true, revision: 4, updatedAt: null, updatedBy: null, reason: null };
describe('flag change', () => {
  it('sends the revision the operator saw and a trimmed reason', () => {
    expect(planFlagChange(flag, false, '  Provider incident  ')).toEqual({ key: 'chat', body: { enabled: false, expectedRevision: 4, reason: 'Provider incident' } });
  });
  it('refuses no-op changes and missing/oversized reasons before calling the API', () => {
    expect(planFlagChange(flag, true, 'Nothing to change')).toHaveProperty('error');
    expect(planFlagChange(flag, false, 'shrt')).toHaveProperty('error');
    expect(planFlagChange(flag, false, 'x'.repeat(301))).toHaveProperty('error');
  });
  it('never shows a flag as able to enable an unconfigured feature', () => {
    expect(effectiveLabel({ configured: false, flag: true })).toContain('Chưa cấu hình');
    expect(effectiveLabel({ configured: true, flag: false })).toContain('tắt');
    expect(effectiveLabel({ configured: true, flag: true })).toBe('Đang bật');
  });
});
