import { surfaceDepth } from '../../../shared/components/surface-depth';
import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { ClayIllustration } from '../../../shared/components/ClayIllustration';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { ActivityIndicator, Avatar, Divider, Snackbar, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { useAuth } from '../../auth/context/AuthProvider';
import { authMessage } from '../../auth/services/auth-flow';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { destructiveColors } from '../../../shared/preferences/palette';
import { PreferenceToggle } from '../../../shared/components/PreferenceToggle';
import { AppIcon } from '../../../shared/components/AppIcon';
import { disablePush, pushController } from '../../notifications/services/push';
import { pushStateMessage } from '../../notifications/services/push-copy';
import { useProfile } from '../hooks/useProfile';
import { SecurityDialog } from '../components/SecurityDialog';
import { PolicyDialog } from '../components/PolicyDialog';
import type { MainStackParams } from '../../../app/navigation/navigation.types';

import { useResponsiveLayout } from '../../../shared/layout/useResponsiveLayout';
import { TimezoneSetting } from '../../../shared/preferences/TimezoneSetting';

export function ProfileScreen() {
  const { manager, user } = useAuth(), { t, mode, language, setMode, setLanguage } = usePreferences(), theme = useTheme();
  const layout = useResponsiveLayout();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParams>>();
  const { profile, setProfile, loading, error, load } = useProfile();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [permission, setPermission] = useState(false);
  const [remove, setRemove] = useState(false), [changePassword, setChangePassword] = useState(false), [policy, setPolicy] = useState<'privacy' | 'terms' | null>(null);
  const lock = useRef(false), alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const refresh = () => { void Notifications.getPermissionsAsync().then(p => { if (alive.current) setPermission(p.granted); }).catch(() => {}); };
    refresh();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { alive.current = false; sub.remove(); };
  }, []);
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try { await action(); }
    catch (e) { if (alive.current) setMessage(e instanceof Error && e.message.startsWith('Notification')
      ? t('Enable notifications in Android Settings.', 'Bật quyền thông báo trong cài đặt Android.')
      : t(authMessage(e), 'Thao tác thất bại. Kiểm tra kết nối rồi thử lại.')); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const section = { ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, borderRadius: 26, overflow: 'hidden' as const };
  const row = (title: string, icon: string, action: () => void) => <Pressable
    disabled={busy} onPress={action} accessibilityRole="button" accessibilityLabel={title}
    style={({ pressed }) => [styles.accountRow, { opacity: busy ? .5 : pressed ? .65 : 1 }]}>
    <AppIcon name={icon} color={theme.colors.primary} size={20} />
    <Text style={{ flex: 1, fontSize: layout.compact ? 14 : 15, color: theme.colors.onSurface }}>{title}</Text>
    <AppIcon name="chevron-right" size={18} color={theme.colors.primary} />
  </Pressable>;
  return <>
    <ScreenHeader title={t('Profile', 'Hồ sơ')} />
    <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: layout.gutter, paddingBottom: 24, gap: layout.settingsGap }]} refreshControl={<RefreshControl refreshing={loading && Boolean(profile)} onRefresh={() => void load()} tintColor={theme.colors.primary} colors={[theme.colors.primary]} />}>
      <View style={[section, { padding: layout.compact ? 16 : 20, gap: 16 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {profile?.avatar ? <Avatar.Image size={layout.settingsAvatarSize} source={{ uri: profile.avatar }} />
          : <Avatar.Text size={layout.settingsAvatarSize} label={(profile?.displayName || user?.email || 'L').slice(0, 1).toUpperCase()} />}
        <View style={{ flex: 1, gap: 6 }}>
          <Text variant="titleMedium" style={{ fontWeight: '600', color: theme.colors.primary }}>{profile?.displayName || t('Lens explorer', 'Người dùng Lens')}</Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{user?.email}</Text>
        </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Button compact icon="pencil-outline" mode="outlined" style={{ flexShrink: 1 }} contentStyle={{ minHeight: 48 }}
            disabled={busy || !profile || loading || error} onPress={() => navigation.navigate('EditProfile')}>{t('Edit profile', 'Sửa hồ sơ')}</Button>
          <ClayIllustration kind="privacy" size={76} />
        </View>
      </View>
      {loading && !profile && <ActivityIndicator accessibilityLabel={t('Loading profile', 'Đang tải hồ sơ')} />}
      {error && <View style={[section, { padding: 16, gap: 8 }]}><Text>{t('Could not refresh your profile. Check your connection.', 'Không tải được hồ sơ mới. Kiểm tra kết nối.')}</Text>
        <Button icon="arrow-left" disabled={loading} onPress={() => void load()}>{t('Try again', 'Thử lại')}</Button></View>}
      <Text variant="titleSmall" style={styles.heading}>{t('PREFERENCES', 'TÙY CHỌN')}</Text>
      <View style={[section, { padding: 12, gap: 4 }]}>
        <View style={styles.preferenceRow}>
          <AppIcon name="white-balance-sunny" size={20} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ flex: 1 }}>{t('Appearance', 'Giao diện')}</Text>
          <PreferenceToggle checked={mode === 'dark'} onChange={dark => setMode(dark ? 'dark' : 'light')}
            kind="appearance" label={t('Appearance', 'Giao diện')} values={[t('Light', 'Sáng'), t('Dark', 'Tối')]} />
        </View>
        <View style={styles.preferenceRow}>
          <AppIcon name="translate" size={20} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ flex: 1 }}>{t('Language', 'Ngôn ngữ')}</Text>
          <PreferenceToggle checked={language === 'vi'} onChange={vietnamese => setLanguage(vietnamese ? 'vi' : 'en')}
            kind="language" label={t('Language', 'Ngôn ngữ')} values={['EN', 'VN']} />
        </View>
        <TimezoneSetting />
        <Divider />
        <View style={styles.preferenceRow}>
          <AppIcon name="bell-outline" size={20} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ flex: 1 }}>{t('Push notifications', 'Thông báo đẩy')}</Text>
          <PreferenceToggle kind="notification" label={t('Push notifications', 'Thông báo đẩy')}
            values={[t('Off', 'Tắt'), t('On', 'Bật')]} disabled={busy || !profile || loading || error}
            checked={Boolean(profile?.pushEnabled) && permission} onChange={enabled => void run(async () => {
            const result = enabled ? await pushController.enable() : await pushController.disable();
            if (!alive.current) return;
            if (result.profile) setProfile(result.profile);
            if (result.state === 'on') setPermission(true);
            const note = pushStateMessage(result.state, t);
            if (note) setMessage(note);
          })} />
        </View>
        <Text variant="bodySmall" style={[styles.pushDescription, { color: theme.colors.onSurfaceVariant }]}>{t('Know when your results are ready', 'Nhận tin khi kết quả sẵn sàng')}</Text>
        {!permission && <Pressable accessibilityRole="button" accessibilityLabel={t('Notification settings', 'Cài đặt thông báo')}
          disabled={busy} onPress={() => void run(() => Linking.openSettings())}
          style={({ pressed }) => [styles.notificationSettings, { opacity: busy ? .5 : pressed ? .65 : 1 }]}>
          <AppIcon name="cog-outline" size={20} color={theme.colors.primary} />
          <Text variant="labelLarge" style={{ flex: 1, color: theme.colors.primary }}>{t('Notification settings', 'Cài đặt thông báo')}</Text>
        </Pressable>}
      </View>
      <Text variant="titleSmall" style={styles.heading}>{t('ABOUT & PRIVACY', 'THÔNG TIN & RIÊNG TƯ')}</Text>
      <View style={section}>
        {row(t('Help & FAQ', 'Hướng dẫn & FAQ'), 'help-circle-outline', () => navigation.navigate('Help'))}<Divider />
        {row(t('Privacy policy', 'Chính sách riêng tư'), 'shield-check-outline', () => setPolicy('privacy'))}<Divider />
        {row(t('Terms of use', 'Điều khoản sử dụng'), 'file-document-outline', () => setPolicy('terms'))}
      </View>
      <Text variant="titleSmall" style={styles.heading}>{t('ACCOUNT', 'TÀI KHOẢN')}</Text>
      <View style={section}>
        {profile?.canChangePassword === true && <>
          {row(t('Change password', 'Đổi mật khẩu'), 'lock-outline', () => setChangePassword(true))}<Divider />
        </>}
        {row(t('Sign out', 'Đăng xuất'), 'logout', () => Alert.alert(t('Sign out?', 'Đăng xuất?'), t('You can sign in again anytime.', 'Bạn có thể đăng nhập lại bất cứ lúc nào.'), [
          { text: t('Cancel', 'Hủy'), style: 'cancel' }, { text: t('Sign out', 'Đăng xuất'), onPress: () => void run(async () => { try { await disablePush(); } finally { await manager.logout(); } }) },
        ]))}
      </View>
      <Button mode="contained" icon="delete-outline" buttonColor={destructiveColors.background} textColor={destructiveColors.foreground} contentStyle={{ minHeight: layout.compact ? 48 : 52 }} disabled={busy || !profile || loading || error} onPress={() => setRemove(true)}>{t('Delete account', 'Xóa tài khoản')}</Button>
      <Text variant="bodySmall" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>Githot Lens 0.1.2</Text>
    </ScrollView>
    <SecurityDialog action={remove ? 'delete' : changePassword && profile?.canChangePassword === true ? 'password' : null} hasPassword={profile?.hasPassword === true} onClose={() => { setRemove(false); setChangePassword(false); }} />
    <PolicyDialog policy={policy} onClose={() => setPolicy(null)} />
    <Snackbar visible={Boolean(message)} onDismiss={() => setMessage('')} duration={6000} style={{ bottom: 8 }}>{message}</Snackbar>
  </>;
}
const styles = StyleSheet.create({
  content: { padding: 20, paddingTop: 16, paddingBottom: 130, gap: 16, width: '100%', maxWidth: 600, alignSelf: 'center' },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  pushDescription: { paddingLeft: 30, paddingBottom: 4 },
  notificationSettings: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 14, paddingVertical: 10 },
  heading: { paddingHorizontal: 4, marginTop: 4, letterSpacing: .7, fontSize: 12 },
});
