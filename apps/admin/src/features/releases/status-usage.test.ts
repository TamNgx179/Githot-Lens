import { describe, expect, it } from 'vitest';
import type { AiUsageDay } from '../../api/client';
import { usageErrors, usageLatency } from './StatusView';

const row = (patch: Partial<AiUsageDay>): AiUsageDay => ({ date: '2026-12-07', provider: 'codex', model: 'gpt-5', calls: 0, completed: 0,
  usageMissing: 0, inputTokens: 0, outputTokens: 0, latencyMsSum: 0, embedBatches: 0, embedTexts: 0, errors: {}, ...patch });

describe('AI usage row', () => {
  it('averages latency over calls that reached the provider and shows a dash when none did', () => {
    expect(usageLatency(row({ calls: 2, embedBatches: 2, latencyMsSum: 4000 }))).toBe('1.000 ms');
    expect(usageLatency(row({ errors: { BUDGET_EXCEEDED: 3 } }))).toBe('—');
  });
  it('lists error codes in a stable order and hides zero counts', () => {
    expect(usageErrors(row({ errors: { TIMEOUT: 2, RATE_LIMITED: 1, OTHER: 0 } }))).toBe('RATE_LIMITED 1 · TIMEOUT 2');
    expect(usageErrors(row({}))).toBe('');
  });
});
