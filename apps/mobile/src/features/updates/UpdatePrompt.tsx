import { useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../shared/components/KeyboardSafeDialog';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { ANDROID_BUILD } from './release-info';
import { checkUpdate, snoozeValue, UPDATE_URL, type AppUpdate } from './update-check';

const SNOOZE_KEY = 'lens-update-later', CHECK_EVERY = 6 * 3_600_000;

/** Tells people about a newer version. The browser downloads it and Android installs it; Lens does neither. */
export function UpdatePrompt() {
  const { t, timezoneReady: ready } = usePreferences(), { colors } = useTheme(), checkedAt = useRef(0), running = useRef(false);
  const [update, setUpdate] = useState<AppUpdate | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (running.current || checkedAt.current && Date.now() - checkedAt.current < CHECK_EVERY) return;
      running.current = true;
      try {
        const found = await checkUpdate();
        // An answer lasts for hours, so opening Lens often does not load the server.
        if (found !== undefined) checkedAt.current = Date.now();
        if (!found) return;
        const later = !found.required && await SecureStore.getItemAsync(SNOOZE_KEY).catch(() => null) === snoozeValue(found);
        if (alive && !later) setUpdate(found);
      } finally { running.current = false; }
    };
    void check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => { alive = false; sub.remove(); };
  }, []);
  // Wait for the saved language; before that the text would flash in English over the start screen.
  if (!update || !ready) return null;
  const later = () => {
    if (update.required) return;
    void SecureStore.setItemAsync(SNOOZE_KEY, snoozeValue(update)).catch(() => undefined);
    setFailed(false); setUpdate(null);
  };
  const open = () => { setFailed(false); void Linking.openURL(UPDATE_URL).catch(() => setFailed(true)); };
  const button = { minHeight: 48 };
  return <KeyboardSafeDialog visible busy={false} onClose={later} actionsLayout="row" actions={<>
    {!update.required && <Button contentStyle={button} onPress={later}>{t('Later', 'Để sau')}</Button>}
    <Button mode="contained" contentStyle={button} onPress={open}>{t('Update', 'Cập nhật')}</Button>
  </>}>
    <Text variant="titleLarge" accessibilityRole="header">{update.required ? t('Update to continue', 'Cần cập nhật để dùng tiếp') : t('New version available', 'Đã có bản mới')}</Text>
    <Text>{t(`Version ${update.versionName}. You have ${ANDROID_BUILD.versionName}.`, `Bản ${update.versionName}. Bạn đang dùng ${ANDROID_BUILD.versionName}.`)}</Text>
    <Text>{t('Open the downloaded file to install. Your data stays.', 'Tải xong, mở file để cài. Dữ liệu vẫn được giữ.')}</Text>
    {failed && <Text accessibilityRole="alert" style={{ color: colors.error }}>{t(`Could not open the browser. Go to ${UPDATE_URL}`, `Không mở được trình duyệt. Hãy vào ${UPDATE_URL}`)}</Text>}
  </KeyboardSafeDialog>;
}
