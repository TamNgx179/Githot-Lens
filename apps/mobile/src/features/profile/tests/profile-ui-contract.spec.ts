import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Profile UI contract', () => {
  const screen = readFileSync(resolve(__dirname, '../screens/ProfileScreen.tsx'), 'utf8');
  it('uses the shared brand color for profile row, field and back icons', () => {
    const edit = readFileSync(resolve(__dirname, '../screens/EditProfileScreen.tsx'), 'utf8');
    const nav = readFileSync(resolve(__dirname, '../../../app/navigation/MainNavigator.tsx'), 'utf8');
    expect(screen).toContain('name={icon} color={theme.colors.primary}');
    expect(screen).toContain('name="chevron-right" size={18} color={theme.colors.primary}');
    for (const icon of ['account-outline', 'email-outline', 'phone-outline', 'map-marker-outline']) {
      expect(edit).toContain(`icon="${icon}" color={theme.colors.primary}`);
    }
    expect(nav).toContain('icon="arrow-left" iconColor={theme.colors.primary}');
  });
  it('keeps the avatar unobstructed and uses inline preference switches', () => {
    const edit = readFileSync(resolve(__dirname, '../screens/EditProfileScreen.tsx'), 'utf8');
    expect(edit).not.toContain("position: 'absolute', right: -9");
    expect(edit).toContain("t('Change photo', 'Đổi ảnh')");
    expect(screen).toContain('PreferenceToggle');
    expect(screen).not.toContain('<AnimatedChoice');
    expect(screen).not.toContain('<List.Item');
  });
  it('uses the same toggle for push and aligns its helper/settings under the title', () => {
    expect(screen).toContain('kind="notification"');
    expect(screen).not.toContain('<Switch');
    expect(screen).toContain('styles.pushDescription');
    expect(screen).toContain('styles.notificationSettings');
    expect(screen).toContain('checked={Boolean(profile?.pushEnabled) && permission}');
    expect(screen).toContain('disabled={busy || !profile || loading || error}');
  });
  it('hides password management for Google-only accounts and removes Google verification buttons', () => {
    const edit = readFileSync(resolve(__dirname, '../screens/EditProfileScreen.tsx'), 'utf8');
    const dialog = readFileSync(resolve(__dirname, '../components/SecurityDialog.tsx'), 'utf8');
    expect(screen).toContain('profile?.canChangePassword === true &&');
    expect(edit).not.toContain('Change password');
    expect(edit).not.toContain('SecurityDialog');
    expect(edit).not.toContain('Create password');
    expect(dialog).not.toContain('signInWithGoogle');
    expect(dialog).not.toContain('reauthToken');
    expect(dialog).toContain('currentPassword: current');
    expect(dialog).toContain('hiddenCurrent');
    expect(dialog).toContain('hiddenNew');
    expect(dialog).toContain('hiddenConfirm');
    expect(dialog).toContain("(action === 'password' && !hasPassword)");
    expect(dialog).toContain("(hasPassword || action === 'delete')");
    // Account deletion wiring/proof is exercised through the rendered dialog in account-lifecycle.ui.spec.tsx.
    expect(dialog).not.toContain('not available yet');
  });
  it('keeps edit-profile copy minimal without removing validation or read-only email', () => {
    const edit = readFileSync(resolve(__dirname, '../screens/EditProfileScreen.tsx'), 'utf8');
    expect(edit).not.toContain('Your sign-in email cannot be changed here.');
    expect(edit).not.toContain('Phone and address are private');
    expect(edit).not.toContain('Verify your identity before updating your password.');
    expect(edit).not.toContain('(optional)');
    expect(edit).toContain('editable={false}');
    expect(edit).toContain('validateProfileDraft(draft)');
    expect(edit).toContain('<HelperText type="error"');
  });
  it('offers one sign-out action, not logout-all', () => {
    expect(screen).not.toContain('Sign out all devices');
    expect(screen).not.toContain('logoutAll(');
    expect(screen).toContain("t('Sign out',");
  });
  it('centers the identity card with an outlined edit button', () => {
    expect(screen).toContain("identity: { padding: 20, alignItems: 'center'");
    expect(screen).toContain('mode="outlined"');
    expect(screen).toContain("navigation.navigate('EditProfile')");
  });
  it('keeps red deletion behind identity confirmation', () => {
    expect(screen).toContain('buttonColor={destructiveColors.background}');
    expect(screen).toContain("action={remove ? 'delete' : changePassword && profile?.canChangePassword === true ? 'password' : null}");
  });
  it('imports only individual Lucide icons, not the entire catalog', () => {
    const icons = readFileSync(resolve(__dirname, '../../../shared/components/AppIcon.tsx'), 'utf8');
    expect(icons).not.toMatch(/from ['"]lucide-react-native['"]/);
    expect(icons).toContain('lucide-react-native/icons/');
    for (const match of icons.matchAll(/lucide-react-native\/icons\/([^']+)/g)) {
      expect(existsSync(resolve(__dirname, '../../../../../node_modules/lucide-react-native/dist/esm/icons', `${match[1]}.mjs`)) ||
        existsSync(resolve(process.cwd(), '../../node_modules/lucide-react-native/dist/esm/icons', `${match[1]}.mjs`))).toBe(true);
    }
  });
});
