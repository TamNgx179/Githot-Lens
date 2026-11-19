import { useEffect, useRef, useState } from 'react';
import { HelperText, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { useAuth } from '../../auth/context/AuthProvider';
import { accountActions, authApi } from '../../../app/auth-runtime';
import { authMessage } from '../../auth/services/auth-flow';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { destructiveColors } from '../../../shared/preferences/palette';
import { ProfileField } from './ProfileField';
import { AccountCleanupError, type AccountCleanupReceipt } from '../services/delete-account';
import { StaleSessionError } from '../../auth/services/session-manager';
import { changeOwnPassword } from '../services/change-password';
import { FeedbackNotice, useFeedback } from '../../../shared/feedback/FeedbackProvider';

export function SecurityDialog({ action, hasPassword, onClose }: {
  action: 'password' | 'delete' | null; hasPassword: boolean; onClose: () => void;
}) {
  const { manager } = useAuth(), { t } = usePreferences(), theme = useTheme();
  const feedback = useFeedback();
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
    if (action === 'password' && !current) { setMessage(t('Enter your current password.', 'Nhập mật khẩu hiện tại.')); return; }
    if (action === 'password' && (password.length < 8 || password.length > 128 || password !== confirm)) {
      setMessage(t('Use at least 8 characters. Passwords must match.', 'Dùng tối thiểu 8 ký tự. Hai mật khẩu phải khớp.')); return;
    }
    lock.current = true; setBusy(true); setMessage('');
    let confirmed = false;
    const announce = (cleanup?: AccountCleanupReceipt) => {
      confirmed = true;
      feedback.show(action === 'delete' ? cleanup?.state === 'pending'
        ? t('Account deleted. Related data cleanup is pending.', 'Đã xóa tài khoản. Đang dọn dữ liệu liên quan.')
        : t('Account deleted.', 'Đã xóa tài khoản.') : t('Password updated. Please sign in again.', 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.'));
      if (active.current) onClose();
    };
    try {
      if (action === 'delete') {
        if (!accountActions) throw new Error('API_NOT_CONFIGURED');
        await accountActions.deleteAccount({ hasPassword, currentPassword: current }, announce);
      }
      else await changeOwnPassword(manager, authApi!, { currentPassword: current, newPassword: password }, announce);
    } catch (error) {
      if (error instanceof StaleSessionError) return;
      if (error instanceof AccountCleanupError) {
        if (error.canReport()) feedback.show(t('Account deletion confirmed. Local cleanup is incomplete. Reopen the app; do not delete again.', 'Máy chủ đã xác nhận xóa tài khoản. Chưa dọn xong dữ liệu hoặc phiên trên máy. Hãy mở lại app, không cần xóa lại.'), 'info');
      } else if (confirmed) feedback.show(t('Saved on the server. Could not clear the local session. Restart the app.', 'Máy chủ đã xác nhận. Chưa dọn được phiên trên máy, hãy mở lại ứng dụng.'), 'info');
      else {
        const failure = action === 'delete'
          ? t('Could not delete your Lens account. Check your connection or sign in again, then retry.',
            'Chưa xóa được tài khoản Lens. Kiểm tra kết nối hoặc đăng nhập lại Lens rồi thử lại.')
          : t(authMessage(error), 'Không hoàn tất được. Kiểm tra mật khẩu và kết nối rồi thử lại.');
        if (active.current) { setMessage(failure); feedback.show(failure, 'error'); }
      }
    } finally { lock.current = false; if (active.current) setBusy(false); }
  };
  const eye = (hidden: boolean, toggle: () => void, field: string) => <TextInput.Icon
    icon={hidden ? 'eye-off-outline' : 'eye-outline'} disabled={busy}
    accessibilityLabel={t(`${hidden ? 'Show' : 'Hide'} ${field}`, `${hidden ? 'Hiện' : 'Ẩn'} ${field}`)}
    onPress={toggle} forceTextInputFocus={false} color={theme.colors.primary} />;
  return <KeyboardSafeDialog visible={action !== null} busy={busy} onClose={onClose} actionsLayout="row" feedback={<FeedbackNotice />} actions={<>
      <Button mode="contained" buttonColor={theme.colors.primaryContainer} textColor={theme.colors.onPrimaryContainer}
        contentStyle={{ minHeight: 48 }} disabled={busy} onPress={onClose}>{t('Cancel', 'Hủy')}</Button>
      {(hasPassword || action === 'delete') && <Button mode="contained" loading={busy} disabled={busy}
        contentStyle={{ minHeight: 48 }}
        buttonColor={action === 'delete' ? destructiveColors.background : theme.colors.primary}
        textColor={action === 'delete' ? destructiveColors.foreground : theme.colors.onPrimary}
        onPress={() => void submit()}>{action === 'delete' ? t('Delete account', 'Xóa tài khoản') : t('Update password', 'Cập nhật mật khẩu')}</Button>}
    </>}>
    <Text accessibilityRole="header" style={{ fontWeight: '700', fontSize: 22 }}>{action === 'delete' ? t('Delete account?', 'Xóa tài khoản?') : t('Change password', 'Đổi mật khẩu')}</Text>
        {action === 'delete' ? <Text style={{ color: theme.colors.onSurfaceVariant }}>{t(
          'Your Lens account and data will be permanently deleted. Your Google account and device calendar events will be kept.',
          'Tài khoản và dữ liệu Lens sẽ được xóa vĩnh viễn. Tài khoản Google và các sự kiện trong lịch trên điện thoại vẫn được giữ nguyên.',
        )}</Text> : <>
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
