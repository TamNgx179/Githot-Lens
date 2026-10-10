import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { usePreventRemove } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Avatar, Button, HelperText, IconButton, Snackbar, Text, TextInput, useTheme } from 'react-native-paper';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { authApi } from '../../../app/auth-runtime';
import { useAuth } from '../../auth/context/AuthProvider';
import { authMessage } from '../../auth/services/auth-flow';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { MainStackParams } from '../../../app/navigation/navigation.types';
import { useProfile } from '../hooks/useProfile';
import { hasProfileChanges, profileDraft, validateProfileDraft, type ProfileDraft } from '../services/profile-form';
import { ProfileField } from '../components/ProfileField';

const empty: ProfileDraft = { displayName: '', phone: '', address: '', avatar: '' };
export function EditProfileScreen({ navigation }: NativeStackScreenProps<MainStackParams, 'EditProfile'>) {
  const { manager } = useAuth(), { t } = usePreferences(), theme = useTheme(), insets = useSafeAreaInsets();
  const { profile, setProfile, loading, error, load } = useProfile();
  const [draft, setDraft] = useState(empty), [original, setOriginal] = useState(empty), [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [fieldError, setFieldError] = useState<string | null>(null);
  const alive = useRef(true), lock = useRef(false);
  const dirty = initialized && hasProfileChanges(draft, original);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (profile && !initialized) { const next = profileDraft(profile); setDraft(next); setOriginal(next); setInitialized(true); }
  }, [profile, initialized]);
  usePreventRemove(dirty || busy, ({ data }) => {
    if (busy) return;
    Alert.alert(t('Discard changes?', 'Bỏ thay đổi?'), t('Your changes have not been saved.', 'Thay đổi của bạn chưa được lưu.'), [
      { text: t('Keep editing', 'Tiếp tục sửa'), style: 'cancel' },
      { text: t('Discard', 'Bỏ thay đổi'), style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });
  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try { await operation(); }
    catch (e) { if (alive.current) setMessage(t(authMessage(e), 'Không hoàn tất được. Kiểm tra kết nối hoặc quyền truy cập rồi thử lại.')); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const change = (field: keyof ProfileDraft, value: string) => { setDraft(p => ({ ...p, [field]: value })); setFieldError(null); };
  const pickAvatar = async () => {
    const image = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: .8 });
    if (image.canceled) return;
    const thumbnail = await manipulateAsync(image.assets[0].uri, [{ resize: { width: 256, height: 256 } }], { compress: .7, format: SaveFormat.JPEG, base64: true });
    if (!thumbnail.base64 || thumbnail.base64.length > 174740) {
      if (alive.current) setMessage(t('Choose a smaller image.', 'Hãy chọn ảnh nhỏ hơn.')); return;
    }
    if (alive.current) change('avatar', 'data:image/jpeg;base64,' + thumbnail.base64);
  };
  const save = async () => {
    const issue = validateProfileDraft(draft);
    if (issue) { setFieldError(issue); return; }
    const payload = { ...draft, displayName: draft.displayName.trim(), address: draft.address.trim() };
    const next = await manager.authorized(token => authApi!.updateProfile(payload, token));
    if (alive.current) {
      const updated = profileDraft(next);
      setProfile(next); setDraft(updated); setOriginal(updated);
      setMessage(t('Profile saved.', 'Đã lưu hồ sơ.'));
    }
  };
  const card = { backgroundColor: theme.colors.surface, borderRadius: 24, padding: 20, gap: 20 };
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}>
      {loading && !initialized && <ActivityIndicator accessibilityLabel={t('Loading profile', 'Đang tải hồ sơ')} />}
      {error && <View style={card}><Text>{t('Could not load your profile. Check your connection.', 'Không tải được hồ sơ. Kiểm tra kết nối.')}</Text><Button disabled={loading} onPress={() => void load()}>{t('Try again', 'Thử lại')}</Button></View>}
      {initialized && <>
        <View style={[card, { alignItems: 'center', paddingVertical: 26 }]}>
          <View>
            {draft.avatar ? <Avatar.Image size={100} source={{ uri: draft.avatar }} />
              : <Avatar.Text size={100} label={(draft.displayName || profile?.email || 'L').slice(0, 1).toUpperCase()} />}
            <IconButton icon="camera-outline" mode="contained" size={20} disabled={busy} accessibilityLabel={t('Change avatar', 'Đổi ảnh đại diện')}
              onPress={() => void run(pickAvatar)} style={{ position: 'absolute', right: -9, bottom: -5, borderWidth: 3, borderColor: theme.colors.surface, backgroundColor: theme.colors.primaryContainer }} />
          </View>
          <Button disabled={busy} onPress={() => void run(pickAvatar)}>{t('Change photo', 'Đổi ảnh')}</Button>
          {draft.avatar !== '' && <Button compact textColor={theme.colors.onSurfaceVariant} disabled={busy} onPress={() => change('avatar', '')}>{t('Remove photo', 'Xóa ảnh')}</Button>}
        </View>
        <Text variant="titleSmall" style={styles.heading}>{t('PERSONAL INFORMATION', 'THÔNG TIN CÁ NHÂN')}</Text>
        <View style={card}>
          <ProfileField label={t('Display name', 'Tên hiển thị')} value={draft.displayName} onChangeText={v => change('displayName', v)} maxLength={80} disabled={busy}
            autoComplete="name" left={<TextInput.Icon icon="account-outline" />} error={fieldError === 'name'} />
          <ProfileField label={t('Email', 'Email')} value={profile?.email || ''} editable={false} left={<TextInput.Icon icon="email-outline" />} />
          <ProfileField label={t('Phone number', 'Số điện thoại')} value={draft.phone} onChangeText={v => change('phone', v)}
            keyboardType="phone-pad" autoComplete="tel" maxLength={24} disabled={busy} left={<TextInput.Icon icon="phone-outline" />} error={fieldError === 'phone'} />
          {fieldError === 'phone' && <HelperText type="error" visible>{t('Use digits, +, spaces, parentheses or hyphens.', 'Dùng chữ số, +, dấu cách, ngoặc hoặc gạch nối.')}</HelperText>}
          <ProfileField label={t('Address', 'Địa chỉ')} value={draft.address} onChangeText={v => change('address', v)}
            maxLength={240} disabled={busy} multiline left={<TextInput.Icon icon="map-marker-outline" />} error={fieldError === 'address'} />
          {fieldError && fieldError !== 'phone' && <HelperText type="error" visible>{t('Check the selected image and field lengths.', 'Kiểm tra ảnh đã chọn và độ dài thông tin.')}</HelperText>}
        </View>
        <Button mode="contained" icon="check" loading={busy} disabled={busy || !dirty || loading || error} onPress={() => void run(save)} contentStyle={{ minHeight: 52 }}>
          {t('Save changes', 'Lưu thay đổi')}
        </Button>
      </>}
    </ScrollView>
    <Snackbar visible={Boolean(message)} onDismiss={() => setMessage('')} duration={6000}>{message}</Snackbar>
  </KeyboardAvoidingView>;
}
const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, width: '100%', maxWidth: 600, alignSelf: 'center' },
  heading: { paddingHorizontal: 4, marginTop: 8, letterSpacing: 1 },
});
