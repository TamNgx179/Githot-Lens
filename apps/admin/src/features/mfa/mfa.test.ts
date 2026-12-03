import { describe, expect, it } from 'vitest';
import { groupKey, normalizeCode } from './MfaViews';

describe('MFA input helpers', () => {
  it('groups the setup key in fours and keeps only six digits of a pasted code', () => {
    expect(groupKey('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(normalizeCode(' 123 456 ')).toBe('123456');
    expect(normalizeCode('12-34-56-78')).toBe('123456');
  });
});
