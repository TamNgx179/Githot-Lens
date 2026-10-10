import { ScrollView } from 'react-native';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
export function PolicyDialog({ policy, onClose }: { policy: 'privacy' | 'terms' | null; onClose: () => void }) {
  const { t } = usePreferences();
  return <Portal><Dialog visible={policy !== null} onDismiss={onClose} style={{ maxHeight: '85%' }}>
    <Dialog.Title>{policy === 'privacy' ? t('Privacy policy', 'Chính sách riêng tư') : t('Terms of use', 'Điều khoản sử dụng')}</Dialog.Title>
    <Dialog.ScrollArea><ScrollView contentContainerStyle={{ paddingVertical: 16 }}><Text>{policy === 'privacy' ? t(
      'Lens stores your email, optional display name, phone, address and small avatar in MongoDB. Passwords are hashed; refresh tokens use Android secure storage. Push tokens are used only for requested notifications and are not public. Phone and address are not sent to AI. Calendar access requires permission; changes require confirmation. You can remove optional fields, disable notifications or delete your account. Cloud AI requires separate consent. This is a course prototype, not a published service.',
      'Lens lưu email, tên hiển thị, số điện thoại, địa chỉ tùy chọn và ảnh nhỏ trong MongoDB. Mật khẩu được băm, refresh token dùng kho bảo mật Android. Token thiết bị chỉ dùng gửi thông báo đã bật và không công khai. Số điện thoại, địa chỉ không gửi cho AI. Đọc lịch cần quyền, sửa lịch cần xác nhận. Bạn có thể xóa thông tin, tắt thông báo hoặc xóa tài khoản. AI trên máy chủ cần đồng ý riêng. Đây là đồ án thử nghiệm, chưa phải dịch vụ phát hành.',
    ) : t(
      'AI can make mistakes. Review results before use. Calendar changes require explicit confirmation. Only upload content you have permission to process. Network and push delivery are best effort. This prototype does not replace professional advice.',
      'AI có thể sai. Hãy kiểm tra kết quả trước khi sử dụng. Thay đổi lịch cần xác nhận rõ ràng. Chỉ tải nội dung bạn có quyền xử lý. Kết nối và thông báo không đảm bảo tức thời. Đồ án không thay thế tư vấn chuyên môn.',
    )}</Text></ScrollView></Dialog.ScrollArea>
    <Dialog.Actions><Button onPress={onClose}>{t('Close', 'Đóng')}</Button></Dialog.Actions>
  </Dialog></Portal>;
}
