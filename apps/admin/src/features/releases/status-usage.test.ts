import { describe, expect, it } from 'vitest';
import type { AiUsageDay } from '../../api/client';
import { calendarSeries, dailyCalls, formatCount, usageErrors, usageLatency } from './StatusView';

const row = (patch: Partial<AiUsageDay>): AiUsageDay => ({ date: '2026-12-07', provider: 'codex', model: 'gpt-5', calls: 0, completed: 0,
  usageMissing: 0, inputTokens: 0, outputTokens: 0, latencyMsSum: 0, embedBatches: 0, embedTexts: 0, errors: {}, ...patch });

describe('AI usage row', () => {
  it('averages latency over calls that reached the provider and shows a dash when none did', () => {
    expect(usageLatency(row({ calls: 2, embedBatches: 2, latencyMsSum: 4000 }))).toBe('1.000 ms');
    expect(usageLatency(row({ errors: { BUDGET_EXCEEDED: 3 } }))).toBe('—');
  });
  it('lists error codes in a stable order and hides zero counts', () => {
    expect(usageErrors(row({ errors: { TIMEOUT: 2, RATE_LIMITED: 1, OTHER: 0 } }))).toBe('RATE_LIMITED 1; TIMEOUT 2');
    expect(usageErrors(row({}))).toBe('');
  });
  it('never turns unknown metrics into zero and groups only actual UTC dates', () => {
    expect(formatCount(null)).toBe('—'); expect(formatCount(undefined)).toBe('—'); expect(formatCount(0)).toBe('0');
    expect(dailyCalls([row({ date: '2026-12-09', calls: 2 }), row({ date: '2026-12-07', calls: 1 }), row({ date: '2026-12-09', calls: 3 })])).toEqual([['2026-12-07', 1], ['2026-12-09', 5]]);
    expect(dailyCalls([])).toEqual([]);
  });
  it('compares Calendar rejections by source without inventing history before observation', () => {
    expect(calendarSeries(undefined)).toBeNull();
    expect(calendarSeries({ configured: true, ok: true, history: [] })).toBeNull();
    expect(calendarSeries({ configured: true, ok: true, observedSince: '2026-12-18T16:00:00Z', history: [
      { date: '2026-12-17', lensRate: 90, lensQuota: 0, googleRate: 80, googleQuota: 0 },
      { date: '2026-12-19', lensRate: 2, lensQuota: 3, googleRate: 1, googleQuota: 2 },
      { date: '2026-12-18', lensRate: 0, lensQuota: 0, googleRate: 0, googleQuota: 0 },
    ] })).toEqual([{ date: '2026-12-18', lens: 0, google: 0 }, { date: '2026-12-19', lens: 5, google: 3 }]);
  });
});
