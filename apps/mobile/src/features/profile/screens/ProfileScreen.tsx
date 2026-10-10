import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { ActivityIndicator, Avatar, Button, Divider, List, Snackbar, Switch, Text, useTheme } from 'react-native-paper';
import { useAuth } from '../../auth/context/AuthProvider';
import { authApi } from '../../../app/auth-runtime';
import { authMessage } from '../../auth/services/auth-flow';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { destructiveColors } from '../../../shared/preferences/palette';
import { AnimatedChoice } from '../../../shared/components/AnimatedChoice';
import { AppIcon } from '../../../shared/components/AppIcon';
import { disablePush, registerPush } from '../../notifications/services/push';
import { useProfile } from '../hooks/useProfile';
import { SecurityDialog } from '../components/SecurityDialog';
import { PolicyDialog } from '../components/PolicyDialog';
import type { MainStackParams } from '../../../app/navigation/navigation.types';

export function ProfileScreen() {
  const { manager, user } = useAuth(), { t, mode, language, setMode, setLanguage } = usePreferences(), theme = useTheme();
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
  const section = { backgroundColor: theme.colors.surface, borderRadius: 24, overflow: 'hidden' as const };
  const row = (title: string, icon: string, action: () => void, danger = false) => <List.Item title={title}
    titleStyle={{ fontSize: 15, color: danger ? theme.colors.error : theme.colors.onSurface }}
    left={() => <View style={styles.rowIcon}><AppIcon name={icon} color={danger ? theme.colors.error : theme.colors.onSurfaceVariant} size={21} /></View>}
    right={() => <View style={styles.chevron}><AppIcon name="chevron-right" size={19} color={theme.colors.onSurfaceVariant} /></View>}
    disabled={busy} onPress={action} accessibilityLabel={title} style={{ paddingVertical: 10 }} />;
  return <>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading && Boolean(profile)} onRefresh={() => void load()} tintColor={theme.colors.primary} colors={[theme.colors.primary]} />}>
      <Text variant="headlineLarge" style={{ fontWeight: '700' }}>{t('Profile', 'Hồ sơ')}</Text>
      <View style={[section, styles.identity]}>
        {profile?.avatar ? <Avatar.Image size={96} source={{ uri: profile.avatar }} />
          : <Avatar.Text size={96} label={(profile?.displayName || user?.email || 'L').slice(0, 1).toUpperCase()} />}
        <View style={{ alignItems: 'center', gap: 10, width: '100%' }}>
          <Text variant="titleLarge" numberOfLines={2} style={{ textAlign: 'center' }}>{profile?.displayName || t('Lens explorer', 'Người dùng Lens')}</Text>
          <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center' }}>{user?.email}</Text>
          <Button icon="pencil-outline" mode="outlined" contentStyle={{ minHeight: 44 }} style={{ marginTop: 4 }}
            disabled={busy || !profile || loading || error} onPress={() => navigation.navigate('EditProfile')}>{t('Edit profile', 'Sửa hồ sơ')}</Button>
        </View>
      </View>
      {loading && !profile && <ActivityIndicator accessibilityLabel={t('Loading profile', 'Đang tải hồ sơ')} />}
      {error && <View style={[section, { padding: 16, gap: 8 }]}><Text>{t('Could not refresh your profile. Check your connection.', 'Không tải được hồ sơ mới. Kiểm tra kết nối.')}</Text>
        <Button icon="arrow-left" disabled={loading} onPress={() => void load()}>{t('Try again', 'Thử lại')}</Button></View>}
      <Text variant="titleSmall" style={styles.heading}>{t('PREFERENCES', 'TÙY CHỌN')}</Text>
      <View style={[section, { padding: 18, gap: 18 }]}>
        <View style={{ gap: 10 }}><View style={styles.label}><AppIcon name="white-balance-sunny" size={21} color={theme.colors.primary} /><Text variant="titleSmall">{t('Appearance', 'Giao diện')}</Text></View>
          <AnimatedChoice value={mode} onChange={setMode} label={t('Appearance', 'Giao diện')} choices={[
            { value: 'light', label: t('Light', 'Sáng'), icon: 'white-balance-sunny' },
            { value: 'dark', label: t('Dark', 'Tối'), icon: 'moon-waning-crescent' },
          ]} />
        </View>
        <View style={{ gap: 10 }}><View style={styles.label}><AppIcon name="translate" size={21} color={theme.colors.primary} /><Text variant="titleSmall">{t('Language', 'Ngôn ngữ')}</Text></View>
          <AnimatedChoice value={language} onChange={setLanguage} label={t('Language', 'Ngôn ngữ')} choices={[{ value: 'en', label: 'EN' }, { value: 'vi', label: 'VN' }]} />
        </View>
        <Divider />
        <View style={styles.label}><AppIcon name="bell-outline" size={21} color={theme.colors.primary} /><View style={{ flex: 1, gap: 3 }}>
          <Text variant="titleSmall">{t('Push notifications', 'Thông báo đẩy')}</Text><Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('Know when your results are ready', 'Nhận tin khi kết quả sẵn sàng')}</Text>
        </View><Switch accessibilityLabel={t('Push notifications', 'Thông báo đẩy')} disabled={busy || !profile || loading || error}
          value={Boolean(profile?.pushEnabled) && permission} onValueChange={enabled => void run(async () => {
            if (enabled) {
              const result = await registerPush();
              if (!result.enabled) { setMessage(t('Server FCM is not configured yet.', 'Máy chủ chưa cấu hình FCM.')); return; }
            } else await disablePush();
            const next = await manager.authorized(token => authApi!.updateProfile({ pushEnabled: enabled }, token));
            if (alive.current) { setProfile(next); setPermission(enabled); }
          })} />
        </View>
        {!permission && <Button compact icon="cog-outline" onPress={() => void run(() => Linking.openSettings())}>{t('Notification settings', 'Cài đặt thông báo')}</Button>}
      </View>
      <Text variant="titleSmall" style={styles.heading}>{t('ABOUT & PRIVACY', 'THÔNG TIN & RIÊNG TƯ')}</Text>
      <View style={section}>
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
      <Button mode="contained" icon="delete-outline" buttonColor={destructiveColors.background} textColor={destructiveColors.foreground} contentStyle={{ minHeight: 52 }} disabled={busy || !profile || loading || error} onPress={() => setRemove(true)}>{t('Delete account', 'Xóa tài khoản')}</Button>
      <Text variant="bodySmall" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>Githot Lens · 0.1.0</Text>
    </ScrollView>
    <SecurityDialog action={remove ? 'delete' : changePassword && profile?.canChangePassword === true ? 'password' : null} hasPassword={profile?.hasPassword === true} onClose={() => { setRemove(false); setChangePassword(false); }} />
    <PolicyDialog policy={policy} onClose={() => setPolicy(null)} />
    <Snackbar visible={Boolean(message)} onDismiss={() => setMessage('')} duration={6000} style={{ bottom: 95 }}>{message}</Snackbar>
  </>;
}
const styles = StyleSheet.create({
  content: { padding: 20, paddingTop: 16, paddingBottom: 130, gap: 16, width: '100%', maxWidth: 600, alignSelf: 'center' },
  identity: { padding: 28, alignItems: 'center', gap: 16 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heading: { paddingHorizontal: 4, marginTop: 8, letterSpacing: 1 },
  rowIcon: { width: 44, alignItems: 'center', justifyContent: 'center' },
  chevron: { justifyContent: 'center', paddingRight: 8 },
});
