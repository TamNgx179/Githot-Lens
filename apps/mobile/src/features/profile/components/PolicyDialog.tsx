import { Text } from 'react-native-paper';
import { useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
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
    <Text>{policy === 'privacy' ? t(
      'Lens stores your email, optional display name, phone, address and small avatar in MongoDB. Passwords are hashed; refresh tokens use Android secure storage. Push tokens are used only for requested notifications and are not public. Phone and address are not sent to AI. Calendar access requires permission; changes require confirmation. You can remove optional fields, disable notifications or delete your account. Cloud AI requires separate consent. This is a course prototype, not a published service.',
      'Lens lưu email, tên hiển thị, số điện thoại, địa chỉ tùy chọn và ảnh nhỏ trong MongoDB. Mật khẩu được băm, refresh token dùng kho bảo mật Android. Token thiết bị chỉ dùng gửi thông báo đã bật và không công khai. Số điện thoại, địa chỉ không gửi cho AI. Đọc lịch cần quyền, sửa lịch cần xác nhận. Bạn có thể xóa thông tin, tắt thông báo hoặc xóa tài khoản. AI trên máy chủ cần đồng ý riêng. Đây là đồ án thử nghiệm, chưa phải dịch vụ phát hành.',
    ) : t(
      'AI can make mistakes. Review results before use. Calendar changes require explicit confirmation. Only upload content you have permission to process. Network and push delivery are best effort. This prototype does not replace professional advice.',
      'AI có thể sai. Hãy kiểm tra kết quả trước khi sử dụng. Thay đổi lịch cần xác nhận rõ ràng. Chỉ tải nội dung bạn có quyền xử lý. Kết nối và thông báo không đảm bảo tức thời. Đồ án không thay thế tư vấn chuyên môn.',
    )}</Text>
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
