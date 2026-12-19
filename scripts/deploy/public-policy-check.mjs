// Read-only acceptance probe. No auth, cookies, redirects, ENV files or account writes.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function policyOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || url.port || !url.hostname.includes('.') || /(^|\.)(localhost|invalid|example|test)$/.test(url.hostname)
      || /^\d+(?:\.\d+){3}$/.test(url.hostname) || url.hostname.includes(':')) throw new Error('INVALID_PUBLIC_ORIGIN');
  return url.origin;
}

async function boundedText(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      bytes += part.value.byteLength;
      if (bytes > 262144) throw new Error('BODY_TOO_LARGE');
      text += decoder.decode(part.value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function checkPublicPolicies(value, request = fetch) {
  const origin = policyOrigin(value);
  const expected = { privacyUrl: origin + '/v1/public/privacy', deletionUrl: origin + '/v1/public/account-deletion' };
  const issues = [], checks = [];
  for (const [name, path] of [['links', '/v1/auth/account-links'], ['privacy', '/v1/public/privacy'], ['deletion', '/v1/public/account-deletion']]) {
    try {
      const response = await request(origin + path, { method: 'GET', redirect: 'manual', credentials: 'omit',
        headers: { Accept: name === 'links' ? 'application/json' : 'text/html' }, signal: AbortSignal.timeout(10000) });
      if (response.status !== 200) { await response.body?.cancel(); issues.push(name + ':HTTP_' + response.status); continue; }
      const contentType = response.headers.get('content-type') || '';
      if (!(name === 'links' ? /^application\/json\b/i : /^text\/html\b/i).test(contentType)) {
        await response.body?.cancel(); issues.push(name + ':CONTENT_TYPE'); continue;
      }
      const text = await boundedText(response);
      const previousIssues = issues.length;
      if (name === 'links') {
        const links = JSON.parse(text);
        if (!links || links.privacyUrl !== expected.privacyUrl || links.deletionUrl !== expected.deletionUrl) issues.push('links:NOT_CONFIGURED_FOR_BUNDLED_PAGES');
      } else {
        if (!/Githot Lens/.test(text) || !/minhtam1792005@gmail\.com/.test(text)
            || !/<html\b/i.test(text) || /<script\b|<form\b/i.test(text)) issues.push(name + ':UNEXPECTED_CONTENT');
        if (name === 'deletion' && !/mailto:/.test(text)) issues.push('deletion:NO_REQUEST_CHANNEL');
      }
      if (issues.length === previousIssues) checks.push(name);
    } catch { issues.push(name + ':REQUEST_OR_CONTENT_FAILED'); }
  }
  return { origin, passed: issues.length === 0, checks, issues, suggestedConfiguration: {
    PUBLIC_PRIVACY_URL: expected.privacyUrl, PUBLIC_DELETION_URL: expected.deletionUrl,
  }, limitation: 'Checks public HTTP resources only; does not certify policy accuracy, inbox operation or Play approval.' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('USAGE');
    const result = await checkPublicPolicies(process.argv[2]);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.passed ? 0 : 1;
  } catch {
    console.error('Provide one public HTTPS origin, without credentials, path or query. No request was made.');
    process.exitCode = 2;
  }
}
