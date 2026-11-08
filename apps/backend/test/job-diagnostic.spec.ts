import { describe, it, expect } from '@jest/globals';
import { AiProviderError } from '../src/features/ai/ai-provider.error.js';
import { JobHandlerError } from '../src/features/document-jobs/job-handler.contracts.js';
import { JobFailureError, jobDiagnostic, publicJobDiagnostic } from '../src/features/document-jobs/job-diagnostic.js';

describe('bounded job diagnostics', () => {
  it('classifies only trusted error types without retaining their messages or extra properties', () => {
    const message = 'SYNTHETIC_SECRET_AND_PROVIDER_TEXT';
    expect(jobDiagnostic(new AiProviderError('AUTH_REQUIRED', 'codex', message), 'handler'))
      .toEqual({ version: 1, phase: 'handler', code: 'AI_AUTH_REQUIRED' });
    expect(jobDiagnostic(new JobFailureError('CALENDAR_SOURCE_REF_INVALID'), 'result_validation').code).toBe('CALENDAR_SOURCE_REF_INVALID');
    expect(jobDiagnostic(new JobHandlerError('JOB_CONTEXT_INVALID'), 'handler').code).toBe('JOB_CONTEXT_INVALID');
    for (const error of [new Error(message), { code: 'CALENDAR_OUTPUT_JSON_INVALID', message }, null, message,
      new AiProviderError(message as any, 'codex', message), new JobFailureError(message as any)]) {
      const result = jobDiagnostic(error, 'commit');
      expect(result).toEqual({ version: 1, phase: 'commit', code: 'INTERNAL' });
      expect(JSON.stringify(result)).not.toContain(message);
    }
  });
  it('reconstructs a literal-only projection and omits legacy or forged values', () => {
    const valid = { version: 1, phase: 'input', code: 'JOB_INPUT_INVALID', message: 'PRIVATE', stack: 'PRIVATE', content: 'PRIVATE' };
    expect(publicJobDiagnostic(valid)).toEqual({ version: 1, phase: 'input', code: 'JOB_INPUT_INVALID' });
    for (const value of [undefined, null, [], 'PRIVATE', {}, { ...valid, version: 2 }, { ...valid, code: 'PRIVATE' }, { ...valid, phase: 'PRIVATE' }])
      expect(publicJobDiagnostic(value)).toBeUndefined();
  });
});
