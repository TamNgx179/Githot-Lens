import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function mobileSourceIssues(source) {
  const issues = [];
  const allowed = new Set(['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_RELEASE_CHANNEL']);
  for (const [, name] of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) {
    if (!allowed.has(name)) issues.push(`Mobile env ngoài allowlist: ${name}`);
  }
  if (/process\.env\s*\[/.test(source)) issues.push('Không dùng dynamic env access trên mobile');
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(source)) issues.push('Private key marker trong source');
  if (/(?:API_KEY|CLIENT_SECRET|SMTP_PASS|JWT_SECRET)\s*[:=]\s*['"][^'"]+['"]/.test(source)) issues.push('Secret literal nghi vấn; kiểm và chuyển server');
  return [...new Set(issues)];
}

export function mrIssues(body) {
  const issues = [];
  const headings = ['What changed', 'Why', 'Verification evidence', 'How to re-test'];
  const sections = new Map();
  for (const match of body.matchAll(/^## (.+)\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)) {
    if (sections.has(match[1])) issues.push('Heading lặp');
    sections.set(match[1], match[2]);
  }
  for (const heading of headings) {
    const content = sections.get(heading)?.trim();
    if (!content || /<!--|\b(?:TODO|TBD|placeholder)\b|Replace this comment/i.test(content)) issues.push(`Thiếu nội dung thật: ${heading}`);
  }
  if (!sections.get('What changed')?.includes('STORE-RULES: reviewed')) issues.push('Thiếu STORE-RULES: reviewed trong What changed');
  return issues;
}

const releaseIds = ['UI-01-04', 'DATA-01', 'POL-01', 'AI-01', 'SEC-PERM', 'REL-01', 'REL-02'];
export function releaseIssues(audit) {
  if (!Array.isArray(audit?.checks)) return ['Audit thiếu checks'];
  const issues = [];
  for (const id of releaseIds) {
    const entries = audit.checks.filter(check => check.id === id);
    if (entries.length !== 1 || entries[0].status !== 'verified' || !entries[0].evidence?.trim()) issues.push(`${id}: chưa có nghiệm thu/bằng chứng được duyệt`);
  }
  return issues;
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

function check(root, mode) {
  const read = path => readFileSync(resolve(root, path), 'utf8');
  if (mode === '--mr') {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    return mrIssues(event.pull_request?.body || '');
  }
  if (mode === '--release') return releaseIssues(JSON.parse(read('docs/release-readiness.json')));
  const issues = [];
  if (!read('CONTRIBUTING.md').includes('docs/store-coding-rules.md')) issues.push('CONTRIBUTING phải link rule');
  const rules = read('docs/store-coding-rules.md');
  for (const id of ['UI-01', 'UI-02', 'UI-03', 'SEC-01', 'DATA-01', 'POL-01', 'AI-01', 'REL-01', 'REL-02']) if (!rules.includes(id)) issues.push(`Rule thiếu ${id}`);
  for (const file of sourceFiles(resolve(root, 'apps/mobile/src'))) for (const issue of mobileSourceIssues(readFileSync(file, 'utf8'))) issues.push(`${file.slice(root.length + 1)}: ${issue}`);
  const required = {
    'apps/mobile/src/features/auth/screens/AuthScreen.tsx': ['SafeAreaView', 'KeyboardAvoidingView', 'ScrollView', 'Retry session restore'],
    'apps/mobile/src/features/profile/screens/EditProfileScreen.tsx': ['ScrollView', 'useSafeAreaInsets', 'Try again'],
    'apps/mobile/src/features/profile/components/SecurityDialog.tsx': ['KeyboardSafeDialog', 'hiddenNew', 'hiddenConfirm'],
    'apps/mobile/src/shared/components/KeyboardSafeDialog.tsx': ['KeyboardAvoidingView', 'ScrollView', 'useSafeAreaInsets', 'keyboardShouldPersistTaps="handled"'],
  };
  for (const [path, markers] of Object.entries(required)) for (const marker of markers) if (!read(path).includes(marker)) issues.push(`${path}: thiếu invariant ${marker}`);
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  try {
    const issues = check(root, process.argv[2]);
    if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
    else console.log('Store rules: PASS (static checks only, not store approval)');
  } catch { console.error('Store rules: không đọc được input; fail closed'); process.exitCode = 1; }
}
