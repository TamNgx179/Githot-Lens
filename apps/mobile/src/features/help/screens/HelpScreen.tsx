import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { IconButton, Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { MainStackParams } from '../../../app/navigation/navigation.types';
import { surfaceDepth } from '../../../shared/components/surface-depth';

type HelpSection = {
  id: string;
  question: readonly [string, string];
  answer: readonly [string, string];
};

const sections: HelpSection[] = [
  {
    id: 'calendar-access',
    question: ['What does calendar access allow?', 'Quyền truy cập lịch dùng để làm gì?'],
    answer: [
      'Lens asks for calendar access only when you choose a calendar feature. Read access lets Lens display events; write access is needed to create or change an event. Calendar changes still require your confirmation. You can review or revoke device-calendar access in Android Settings. Disconnecting a Google calendar is available from Calendar; Google permissions can also be removed from your Google Account.',
      'Lens chỉ xin quyền lịch khi bạn chọn một tính năng dùng lịch. Quyền đọc giúp Lens hiển thị sự kiện; quyền ghi cần cho việc tạo hoặc thay đổi sự kiện. Mọi thay đổi lịch vẫn cần bạn xác nhận. Bạn có thể xem hoặc thu hồi quyền lịch của thiết bị trong Cài đặt Android. Có thể ngắt kết nối lịch Google từ màn hình Lịch; bạn cũng có thể gỡ quyền Lens trong Tài khoản Google.',
    ],
  },
  {
    id: 'ai-cloud-data',
    question: ['When is data sent to AI or the cloud?', 'Khi nào dữ liệu được gửi đến AI hoặc cloud?'],
    answer: [
      'Local processing remains available where the feature supports it. Content is sent to an AI or cloud processor only after the relevant flow shows its purpose and you give the separate consent requested there. Do not upload content you do not have permission to process. Network delivery is best effort; review AI results before using them.',
      'Xử lý trên máy vẫn được giữ lại ở những tính năng hỗ trợ. Nội dung chỉ được gửi đến bộ xử lý AI hoặc cloud sau khi luồng tương ứng nêu rõ mục đích và bạn đồng ý riêng tại đó. Không tải lên nội dung mà bạn không có quyền xử lý. Việc gửi qua mạng là best effort; hãy kiểm tra kết quả AI trước khi sử dụng.',
    ],
  },
  {
    id: 'delete-account',
    question: ['How do I delete my account?', 'Làm sao để xóa tài khoản?'],
    answer: [
      'Open Profile, choose Delete account, review the confirmation, and complete the requested identity check. A confirmed deletion signs you out and requests deletion of the server account data. If local cleanup reports an incomplete result, follow the message and retry the local cleanup steps; do not assume that a local copy was removed until it is gone.',
      'Mở Hồ sơ, chọn Xóa tài khoản, xem lại xác nhận và hoàn tất bước xác minh được yêu cầu. Khi xóa được xác nhận, ứng dụng đăng xuất và yêu cầu xóa dữ liệu tài khoản trên máy chủ. Nếu dọn dẹp trên máy báo chưa hoàn tất, hãy làm theo thông báo và thử lại bước dọn dẹp; không xem là bản sao trên máy đã bị xóa cho đến khi kiểm tra thấy không còn.',
    ],
  },
  {
    id: 'delete-data',
    question: ['How do I delete data without deleting my account?', 'Làm sao để xóa dữ liệu mà không xóa tài khoản?'],
    answer: [
      'Delete documents and drafts from their own Documents or Chat controls. Remove optional profile fields from Edit profile. Turn off push notifications from Profile when you no longer want delivery. These actions do not grant or revoke calendar or AI consent.',
      'Xóa tài liệu và bản nháp bằng các điều khiển tương ứng trong Tài liệu hoặc Chat. Xóa các trường hồ sơ tùy chọn từ Sửa hồ sơ. Tắt thông báo đẩy trong Hồ sơ khi bạn không muốn nhận nữa. Các thao tác này không cấp hoặc thu hồi consent về lịch hay AI.',
    ],
  },
  {
    id: 'disconnect',
    question: ['How do I disconnect a calendar or service?', 'Làm sao để ngắt kết nối lịch hoặc dịch vụ?'],
    answer: [
      'Use the disconnect action in Calendar for a connected Google calendar. To remove Google access completely, also manage Lens in your Google Account. For device calendar access, use Android Settings to revoke permission. Disconnecting changes future access; it does not automatically delete data that already exists, so remove that data separately when needed.',
      'Dùng thao tác ngắt kết nối trong màn hình Lịch đối với lịch Google đã kết nối. Để gỡ hoàn toàn quyền Google, hãy quản lý Lens trong Tài khoản Google. Đối với quyền lịch trên thiết bị, hãy thu hồi trong Cài đặt Android. Ngắt kết nối thay đổi quyền truy cập về sau; không tự động xóa dữ liệu đã có, nên hãy xóa dữ liệu riêng khi cần.',
    ],
  },
];

export function HelpScreen() {
  const { t } = usePreferences();
  const theme = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParams>>();
  const [openId, setOpenId] = useState<string | null>(null);
  const card = { ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface };

  return <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
    <ScreenHeader
      title={t('Guide & FAQ', 'Hướng dẫn & FAQ')}
      leading={<IconButton icon="arrow-left" accessibilityLabel={t('Back', 'Quay lại')} onPress={() => navigation.goBack()} />}
    />
    <ScrollView contentContainerStyle={styles.content}>
      <View style={[styles.intro, card]}>
        <AppIcon name="information-outline" size={24} color={theme.colors.primary} />
        <Text variant="bodyMedium" style={{ flex: 1 }}>{t(
          'This guide explains access, data sharing and account controls. It does not change permissions or consent settings.',
          'Hướng dẫn này giải thích quyền truy cập, chia sẻ dữ liệu và các thao tác tài khoản. Màn hình không thay đổi quyền hoặc consent.',
        )}</Text>
      </View>
      <Text variant="titleSmall" style={styles.heading}>{t('COMMON QUESTIONS', 'CÂU HỎI THƯỜNG GẶP')}</Text>
      <View style={[styles.list, card]}>
        {sections.map((section, index) => {
          const open = openId === section.id;
          return <View key={section.id}>
            {index > 0 && <View style={[styles.divider, { backgroundColor: theme.colors.outlineVariant }]} />}
            <Pressable
              testID={`faq-${section.id}`}
              accessibilityRole="button"
              accessibilityLabel={t(...section.question)}
              accessibilityState={{ expanded: open }}
              onPress={() => setOpenId(open ? null : section.id)}
              style={({ pressed }) => [styles.question, { opacity: pressed ? .65 : 1 }]}
            >
              <Text variant="titleSmall" style={{ flex: 1 }}>{t(...section.question)}</Text>
              <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.primary} />
            </Pressable>
            {open && <Text testID={`faq-answer-${section.id}`} variant="bodyMedium" style={[styles.answer, { color: theme.colors.onSurfaceVariant }]}>{t(...section.answer)}</Text>}
          </View>;
        })}
      </View>
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 20, paddingBottom: 40, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  intro: { borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  heading: { paddingHorizontal: 4, letterSpacing: .7, fontSize: 12 },
  list: { borderRadius: 20, overflow: 'hidden' },
  question: { minHeight: 60, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  answer: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 18, lineHeight: 22 },
  divider: { height: 1, marginHorizontal: 16 },
});
