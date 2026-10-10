import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Profile UI contract', () => {
  const screen = readFileSync(resolve(__dirname, '../screens/ProfileScreen.tsx'), 'utf8');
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
    expect(dialog).toContain('if (lock.current || !hasPassword) return;');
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
    expect(screen).toContain("identity: { padding: 28, alignItems: 'center'");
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
