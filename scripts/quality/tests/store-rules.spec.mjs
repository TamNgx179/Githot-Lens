import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mobileSourceIssues, mrIssues, releaseIssues } from '../store-rules.mjs';
test('public identity allowed; server/dynamic secrets rejected without echoing values', () => {
  assert.deepEqual(mobileSourceIssues('process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID'), []);
  assert.deepEqual(mobileSourceIssues('process.env.EXPO_PUBLIC_RELEASE_CHANNEL'), []);
  assert(mobileSourceIssues('process.env.EXPO_PUBLIC_UNREVIEWED').length);
  assert(mobileSourceIssues('process.env.SMTP_PASS').length);
  assert(mobileSourceIssues('process.env[variable]').length);
  assert(mobileSourceIssues('const API_KEY = "synthetic"').length);
  assert(!mobileSourceIssues('const API_KEY = "synthetic"').join().includes('synthetic'));
});
const valid = '## What changed\nSTORE-RULES: reviewed\nUI-01 dialog fix\n\n## Why\nKeyboard issue\n\n## Verification evidence\nUI-01: node tests exit 0; native test pending\n\n## How to re-test\nRun node tests and open keyboard\n';
test('MR mandatory fields and acknowledgement fail closed', () => {
  assert.deepEqual(mrIssues(valid), []);
  assert(mrIssues(valid.replace('STORE-RULES: reviewed', '')).length);
  assert(mrIssues(valid.replace('Keyboard issue', '<!-- replace -->')).length);
  assert(mrIssues(valid.replace('Keyboard issue', 'TBD')).length);
  assert(mrIssues('## What changed\n').length >= 4);
});
test('release cannot pass missing, blocked, duplicate or empty evidence', () => {
  assert(releaseIssues({ checks: [] }).length);
  const checks = ['UI-01-04', 'DATA-01', 'POL-01', 'AI-01', 'SEC-PERM', 'REL-01', 'REL-02'].map(id => ({ id, status: 'verified', evidence: 'reviewed evidence reference' }));
  assert.deepEqual(releaseIssues({ checks }), []);
  assert(releaseIssues({ checks: [...checks, checks[0]] }).length);
  checks[0].status = 'blocked'; assert(releaseIssues({ checks }).length);
  checks[0].status = 'verified'; checks[0].evidence = ''; assert(releaseIssues({ checks }).length);
});
