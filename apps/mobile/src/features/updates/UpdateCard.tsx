import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../shared/components/DepthControls';
import { surfaceDepth } from '../../shared/components/surface-depth';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { ANDROID_BUILD, distributionChannel, type DistributionChannel } from './release-info';
import { checkAndroidUpdate, openAndroidUpdate, type AndroidUpdate } from './update-service';

export function UpdateCard({ channel = distributionChannel(), baseUrl = process.env.EXPO_PUBLIC_API_URL || '',
  check = checkAndroidUpdate, openUrl = Linking.openURL }: {
  channel?: DistributionChannel; baseUrl?: string; check?: typeof checkAndroidUpdate; openUrl?: (url: string) => Promise<unknown>;
}) {
  const { t } = usePreferences(), theme = useTheme();
  const [update, setUpdate] = useState<AndroidUpdate | null>(null), [state, setState] = useState<'idle' | 'checking' | 'current' | 'available' | 'opening' | 'download' | 'error'>('idle');
  const active = useRef(true), lock = useRef(false), controller = useRef<AbortController | null>(null);
  useEffect(() => { active.current = true; lock.current = false; setUpdate(null); setState('idle'); return () => { active.current = false; controller.current?.abort(); controller.current = null; lock.current = false; }; }, [channel, baseUrl]);
  const run = async () => {
    if (lock.current) return;
    lock.current = true;
    const current = new AbortController(); controller.current = current;
    const timeout = setTimeout(() => current.abort(), 10000);
    try {
      if (channel === 'play' || update) {
        setState('opening'); await openAndroidUpdate(channel, update, baseUrl, openUrl);
        if (active.current && controller.current === current) setState(channel === 'play' ? 'idle' : 'download');
      } else {
        setState('checking'); const found = await check(baseUrl, undefined, current.signal);
        if (active.current && controller.current === current) { setUpdate(found); setState(found ? 'available' : 'current'); }
      }
    } catch { if (active.current && controller.current === current) setState('error'); }
    finally { clearTimeout(timeout); if (controller.current === current) { lock.current = false; controller.current = null; } }
  };
  const busy = state === 'checking' || state === 'opening';
  const actionLabel = channel === 'play' ? t('Open Google Play', 'Mở Google Play') : update ? t('Download update', 'Tải bản cập nhật') : t('Check for updates', 'Kiểm tra cập nhật');
  return <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, borderRadius: 24, padding: 16, gap: 8 }}>
    <Text variant="titleMedium">Githot Lens {ANDROID_BUILD.versionName}</Text>
    <Text accessibilityLiveRegion="polite" style={{ color: state === 'error' ? theme.colors.error : theme.colors.onSurfaceVariant }}>
      {state === 'error' ? t('Could not check for updates. Try again.', 'Chưa kiểm tra được bản mới. Thử lại sau.')
        : state === 'checking' ? t('Checking for updates…', 'Đang kiểm tra phiên bản…')
        : state === 'current' ? t('You are up to date.', 'Bạn đang dùng phiên bản mới nhất.')
        : state === 'download' ? t('Continue in Downloads to install the update.', 'Mở tệp trong mục Tải xuống để cập nhật.')
        : update ? t(`Version ${update.versionName} is available.`, `Đã có phiên bản ${update.versionName}.`)
        : t('Keep Lens up to date.', 'Kiểm tra phiên bản mới của Lens.')}
    </Text>
    <Button accessibilityLabel={actionLabel} mode={update ? 'contained' : 'outlined'} icon={channel === 'play' ? 'google-play' : update ? 'download' : 'refresh'} disabled={busy} loading={busy} onPress={() => void run()}>
      {actionLabel}
    </Button>
  </View>;
}
