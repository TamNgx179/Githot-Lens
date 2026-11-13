import { AiProviderError } from '../ai/ai-provider.error.js';
import { JobHandlerError } from './job-handler.contracts.js';

const phases = ['input', 'handler', 'result_validation', 'commit'] as const;
export type JobFailurePhase = typeof phases[number];
const codes = ['INTERNAL', 'JOB_INPUT_INVALID', 'JOB_RESULT_INVALID', 'PROVIDER_CONSENT_CHANGED',
  'CALENDAR_OUTPUT_JSON_INVALID', 'CALENDAR_OUTPUT_SCHEMA_INVALID', 'CALENDAR_SOURCE_REF_INVALID', 'CALENDAR_STREAM_INVALID',
  'JOB_HANDLER_INVALID', 'JOB_HANDLER_DUPLICATE', 'JOB_HANDLER_UNAVAILABLE', 'JOB_CONTEXT_INVALID', 'JOB_CANCELLED',
  'JOB_DEADLINE_EXCEEDED', 'JOB_COMPLETION_INVALID',
  'AI_NOT_CONFIGURED', 'AI_AUTH_REQUIRED', 'AI_NOT_ELIGIBLE', 'AI_RATE_LIMITED', 'AI_QUOTA_EXHAUSTED', 'AI_COOLDOWN',
  'AI_BUDGET_EXCEEDED', 'AI_SAFETY_BLOCKED', 'AI_INVALID_INPUT', 'AI_INVALID_OUTPUT', 'AI_TIMEOUT', 'AI_ABORTED', 'AI_UNAVAILABLE'] as const;
export type JobFailureCode = typeof codes[number];
export type JobDiagnostic = Readonly<{ version: 1; phase: JobFailurePhase; code: JobFailureCode }>;

/** Never retain messages, stacks, provider bodies or arbitrary exception properties. */
export class JobFailureError extends Error {
  constructor(readonly code: JobFailureCode) { super(code); }
}
export function jobDiagnostic(error: unknown, phase: JobFailurePhase): JobDiagnostic {
  const candidate = error instanceof AiProviderError ? `AI_${error.code}`
    : error instanceof JobFailureError || error instanceof JobHandlerError ? error.code : 'INTERNAL';
  return { version: 1, phase: phases.includes(phase) ? phase : 'handler',
    code: codes.find(code => code === candidate) ?? 'INTERNAL' };
}
/** Re-project stored metadata too: old/corrupt/forged rows must never leak arbitrary strings. */
export function publicJobDiagnostic(value: unknown): JobDiagnostic | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  const phase = phases.find(phase => phase === v.phase), code = codes.find(code => code === v.code);
  return v.version === 1 && phase && code ? { version: 1, phase, code } : undefined;
}
