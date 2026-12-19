import { Text } from 'react-native-paper';
import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { policySections } from '../model/policy-content';
import { Button } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { loadPublicAccountLinks, publicHttpsUrl, type PublicAccountLinks } from '../services/public-account-links';
export function PolicyDialog({ policy, onClose }: { policy: 'privacy' | 'terms' | null; onClose: () => void }) {
  const { t } = usePreferences();
  const [links, setLinks] = useState<PublicAccountLinks | null>(null), [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0), [opening, setOpening] = useState(false), [openFailed, setOpenFailed] = useState(false);
  const openLock = useRef<number | null>(null), epoch = useRef(0);
  useEffect(() => {
    const version = ++epoch.current;
    setLinks(null); setFailed(false); setOpenFailed(false); setOpening(false); openLock.current = null;
    if (policy !== 'privacy') return;
    void loadPublicAccountLinks(process.env.EXPO_PUBLIC_API_URL).then(value => { if (epoch.current === version) setLinks(value); })
      .catch(() => { if (epoch.current === version) setFailed(true); });
    return () => { epoch.current++; };
  }, [policy, retry]);
  const open = async (value: string) => {
    const version = epoch.current;
    if (openLock.current === version) return;
    openLock.current = version; setOpening(true); setOpenFailed(false);
    try { const url = publicHttpsUrl(value); if (!url) throw new Error('PUBLIC_LINK_INVALID'); await Linking.openURL(url); }
    catch { if (epoch.current === version) setOpenFailed(true); }
    finally {
      if (openLock.current === version) openLock.current = null;
      if (epoch.current === version) setOpening(false);
    }
  };
  return <KeyboardSafeDialog visible={policy !== null} busy={false} onClose={onClose}
    actions={<Button contentStyle={{ minHeight: 48 }} onPress={onClose}>{t('Close', 'Đóng')}</Button>}>
    <Text variant="titleLarge">{policy === 'privacy' ? t('Privacy policy', 'Chính sách riêng tư') : t('Terms of use', 'Điều khoản sử dụng')}</Text>
    {(policy ? policySections[policy] : []).map(section => <View key={section.title[0]} style={{ gap: 6, marginTop: 8 }}>
      <Text variant="titleSmall">{t(...section.title)}</Text><Text variant="bodyMedium">{t(...section.body)}</Text>
    </View>)}
    {policy === 'privacy' && <>
      {!links && !failed && <Text accessibilityRole="progressbar">{t('Loading public links…', 'Đang tải liên kết công khai…')}</Text>}
      {failed && <><Text accessibilityRole="alert">{t('Could not load public links.', 'Chưa tải được liên kết công khai.')}</Text>
        <Button onPress={() => setRetry(value => value + 1)}>{t('Try again', 'Thử lại')}</Button></>}
      {links && !links.privacyUrl && !links.deletionUrl && <Text>{t('Public pages are not available yet. You can delete your account in Profile.', 'Chưa có trang công khai. Bạn có thể xóa tài khoản trong Hồ sơ.')}</Text>}
      {links?.privacyUrl && <Button icon="open-in-new" disabled={opening} onPress={() => void open(links.privacyUrl!)}>{t('Read the full privacy policy', 'Đọc chính sách đầy đủ')}</Button>}
      {links?.deletionUrl && <Button icon="open-in-new" disabled={opening} onPress={() => void open(links.deletionUrl!)}>{t('Account deletion outside the app', 'Xóa tài khoản ngoài ứng dụng')}</Button>}
      {openFailed && <Text accessibilityRole="alert">{t('Could not open the link. Try again.', 'Chưa mở được liên kết. Vui lòng thử lại.')}</Text>}
    </>}
  </KeyboardSafeDialog>;
}
