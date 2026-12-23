import { describe, expect, it } from 'vitest';
import { vietnamToday, zaloRunsOut } from './ZaloPanel';

const usage = { configured: true, ok: true, month: '2026-12', limit: 3000, observedSince: '2026-12-01' };
describe('Zalo forecast', () => {
  it('names the day the month runs out at the average rate', () => { expect(zaloRunsOut({ ...usage, sent: 2000 }, '2026-12-10')).toBe('2026-12-15'); });
  it('stays quiet when the month lasts, is used up, or was observed too briefly', () => {
    expect(zaloRunsOut({ ...usage, sent: 300 }, '2026-12-10')).toBeNull(); expect(zaloRunsOut({ ...usage, sent: 3000 }, '2026-12-10')).toBeNull();
    expect(zaloRunsOut({ ...usage, sent: 900, observedSince: '2026-12-09' }, '2026-12-10')).toBeNull(); expect(zaloRunsOut({ ...usage, sent: 0 }, '2026-12-10')).toBeNull(); expect(zaloRunsOut({ ...usage, sent: 9 }, '2027-01-01')).toBeNull();
  });
  it('uses the day in Vietnam', () => { expect(vietnamToday(Date.parse('2026-12-31T18:00:00Z'))).toBe('2027-01-01'); });
});
