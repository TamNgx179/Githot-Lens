import { useEffect, useRef, useState } from 'react';
import { Button, HelperText, Text, TextInput, useTheme } from 'react-native-paper';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { useAuth } from '../../auth/context/AuthProvider';
import { authApi } from '../../../app/auth-runtime';
import { authMessage } from '../../auth/services/auth-flow';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { destructiveColors } from '../../../shared/preferences/palette';
import { ProfileField } from './ProfileField';
import { deleteOwnAccount } from '../services/delete-account';

export function SecurityDialog({ action, hasPassword, onClose }: {
  action: 'password' | 'delete' | null; hasPassword: boolean; onClose: () => void;
}) {
  const { manager } = useAuth(), { t } = usePreferences(), theme = useTheme();
  const [current, setCurrent] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState('');
  const [hiddenCurrent, setHiddenCurrent] = useState(true), [hiddenNew, setHiddenNew] = useState(true), [hiddenConfirm, setHiddenConfirm] = useState(true);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const lock = useRef(false), active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    setCurrent(''); setPassword(''); setConfirm(''); setMessage('');
    setHiddenCurrent(true); setHiddenNew(true); setHiddenConfirm(true);
  }, [action]);
  const submit = async () => {
    if (lock.current || !action || (action === 'password' && !hasPassword)) return;
    if (hasPassword && !current) { setMessage(t('Enter your current password.', 'Nhập mật khẩu hiện tại.')); return; }
    if (action === 'password' && (password.length < 8 || password.length > 128 || password !== confirm)) {
      setMessage(t('Use at least 8 characters. Passwords must match.', 'Dùng tối thiểu 8 ký tự. Hai mật khẩu phải khớp.')); return;
    }
    lock.current = true; setBusy(true); setMessage('');
    try {
      if (action === 'delete') await deleteOwnAccount(manager, authApi!, hasPassword, current);
      else {
        await manager.authorized(token => authApi!.changePassword({ currentPassword: current, newPassword: password }, token));
        await manager.logout();
      }
    } catch (error) {
      if (active.current) setMessage(t(authMessage(error), 'Không hoàn tất được. Kiểm tra mật khẩu và kết nối rồi thử lại.'));
    } finally { lock.current = false; if (active.current) setBusy(false); }
  };
  const eye = (hidden: boolean, toggle: () => void, field: string) => <TextInput.Icon
    icon={hidden ? 'eye-off-outline' : 'eye-outline'} disabled={busy}
    accessibilityLabel={t(`${hidden ? 'Show' : 'Hide'} ${field}`, `${hidden ? 'Hiện' : 'Ẩn'} ${field}`)}
    onPress={toggle} forceTextInputFocus={false} color={theme.colors.primary} />;
  return <KeyboardSafeDialog visible={action !== null} busy={busy} onClose={onClose} actions={<>
      <Button disabled={busy} onPress={onClose}>{hasPassword ? t('Cancel', 'Hủy') : t('Close', 'Đóng')}</Button>
      {(hasPassword || action === 'delete') && <Button mode="contained" loading={busy} disabled={busy}
        buttonColor={action === 'delete' ? destructiveColors.background : theme.colors.primary}
        textColor={action === 'delete' ? destructiveColors.foreground : theme.colors.onPrimary}
        onPress={() => void submit()}>{action === 'delete' ? t('Delete account', 'Xóa tài khoản') : t('Update password', 'Cập nhật mật khẩu')}</Button>}
    </>}>
    <Text accessibilityRole="header" style={{ fontWeight: '700', fontSize: 22 }}>{action === 'delete' ? t('Delete account?', 'Xóa tài khoản?') : t('Change password', 'Đổi mật khẩu')}</Text>
        {!hasPassword ? <Text style={{ color: theme.colors.onSurfaceVariant }}>{t(
          'This cannot be undone. Confirm your Google account to delete your Lens data. Your system calendar events will stay.',
          'Không thể hoàn tác. Xác nhận tài khoản Google để xóa dữ liệu Lens. Lịch trên điện thoại được giữ nguyên.',
        )}</Text> : <>
          {action === 'delete' && <Text style={{ color: theme.colors.onSurfaceVariant }}>{t('This cannot be undone. Your system calendar events will stay.', 'Không thể hoàn tác. Lịch trên điện thoại được giữ nguyên.')}</Text>}
          <ProfileField label={t('Current password', 'Mật khẩu hiện tại')} value={current} onChangeText={setCurrent}
            secureTextEntry={hiddenCurrent} disabled={busy} maxLength={128} autoCapitalize="none" autoCorrect={false} autoComplete="current-password"
            right={eye(hiddenCurrent, () => setHiddenCurrent(v => !v), t('current password', 'mật khẩu hiện tại'))} />
          {action === 'password' && <>
            <ProfileField label={t('New password', 'Mật khẩu mới')} value={password} onChangeText={setPassword}
              secureTextEntry={hiddenNew} disabled={busy} maxLength={128} autoCapitalize="none" autoCorrect={false} autoComplete="new-password"
              right={eye(hiddenNew, () => setHiddenNew(v => !v), t('new password', 'mật khẩu mới'))} />
            <ProfileField label={t('Confirm password', 'Xác nhận mật khẩu')} value={confirm} onChangeText={setConfirm}
              secureTextEntry={hiddenConfirm} disabled={busy} maxLength={128} autoCapitalize="none" autoCorrect={false} autoComplete="new-password"
              right={eye(hiddenConfirm, () => setHiddenConfirm(v => !v), t('confirm password', 'xác nhận mật khẩu'))} />
          </>}
        </>}
        {message !== '' && <HelperText type="error" visible accessibilityLiveRegion="polite">{message}</HelperText>}
  </KeyboardSafeDialog>;
}
