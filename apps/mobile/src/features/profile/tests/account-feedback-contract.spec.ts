import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Supplemental source checks, not a native layout/accessibility test.
const read = (path: string) => readFileSync(resolve(__dirname, '../../../', path), 'utf8');
it('states the deletion consequences without the old abrupt phrase', () => {
  const dialog = read('features/profile/components/SecurityDialog.tsx');
  expect(dialog).not.toContain('Không thể hoàn tác'); expect(dialog).not.toContain('This cannot be undone');
  expect(dialog).toContain('xóa vĩnh viễn'); expect(dialog).toContain('lịch trên điện thoại vẫn được giữ nguyên');
  expect(dialog).not.toContain('Xác nhận tài khoản Google');
  expect(dialog).toContain('Tài khoản Google và các sự kiện');
});
it('requests right-aligned row actions with colored Cancel and full touch targets', () => {
  const dialog = read('features/profile/components/SecurityDialog.tsx'), shell = read('shared/components/KeyboardSafeDialog.tsx');
  expect(dialog).toContain('actionsLayout="row"'); expect(dialog).toContain('buttonColor={theme.colors.primaryContainer}');
  expect(dialog).toContain('textColor={theme.colors.onPrimaryContainer}'); expect(dialog).toContain('minHeight: 48');
  expect(shell).toContain("actionsLayout === 'row' ? 'row'"); expect(shell).toContain("justifyContent: 'flex-end'");
  // Wrapping is reviewed natively: explicit row actions must remain on one row.
});
it('hosts feedback outside the auth subtree and inside native confirmation dialogs', () => {
  expect(read('app/AppProviders.tsx')).toContain('<FeedbackProvider>{authManager ? <AuthProvider');
  expect(read('features/profile/components/SecurityDialog.tsx')).toContain('feedback={<FeedbackNotice />}');
  expect(read('features/profile/screens/EditProfileScreen.tsx')).not.toContain('<Snackbar');
});
it('uses safe-area top-right placement, bounded width, live announcement and dismiss target', () => {
  const notice = read('shared/feedback/FeedbackProvider.tsx');
  expect(notice).toContain('top: insets.top + 8'); expect(notice).toContain('right: Math.max(insets.right, 12)');
  expect(notice).toContain('maxWidth: Math.min(260, width - insets.left - insets.right - 24)');
  expect(notice).not.toContain('width: Math.min(');
  expect(notice).toContain('accessibilityLiveRegion="polite"');
  expect(notice).toContain('hitSlop={{ top: 8, bottom: 8, left: 0, right: 0 }}');
  expect(notice).toContain('minHeight: 32'); expect(notice).toContain('flexShrink: 1');
  expect(notice.match(/<Pressable /g)).toHaveLength(1);
  expect(notice).not.toContain('minWidth: 48');
});
