const codes = ['INTERNAL', 'JOB_INPUT_INVALID', 'JOB_RESULT_INVALID', 'PROVIDER_CONSENT_CHANGED',
  'CALENDAR_OUTPUT_JSON_INVALID', 'CALENDAR_OUTPUT_SCHEMA_INVALID', 'CALENDAR_SOURCE_REF_INVALID', 'CALENDAR_STREAM_INVALID',
  'AI_NOT_CONFIGURED', 'AI_AUTH_REQUIRED', 'AI_NOT_ELIGIBLE', 'AI_RATE_LIMITED', 'AI_QUOTA_EXHAUSTED', 'AI_COOLDOWN',
  'AI_BUDGET_EXCEEDED', 'AI_SAFETY_BLOCKED', 'AI_INVALID_INPUT', 'AI_INVALID_OUTPUT', 'AI_TIMEOUT', 'AI_ABORTED', 'AI_UNAVAILABLE'] as const;
export type DocumentJobDiagnostic = { version: 1; phase: 'input' | 'handler' | 'result_validation' | 'commit'; code: typeof codes[number] };
export function parseJobDiagnostic(value: unknown): DocumentJobDiagnostic | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const phase = (['input', 'handler', 'result_validation', 'commit'] as const).find(p => p === v.phase);
  const code = codes.find(c => c === v.code);
  return v.version === 1 && phase && code ? { version: 1, phase, code } : undefined;
}
