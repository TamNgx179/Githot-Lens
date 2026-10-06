import { StatusBar, StyleSheet, Text, View } from 'react-native';
import { AuthProvider } from './src/features/auth/ui/AuthProvider';
import { authManager } from './src/app/auth-runtime';

export default function App() {
  const content = <AppContent />;
  return authManager ? <AuthProvider manager={authManager}>{content}</AuthProvider> : content;
}
function AppContent() {
  return (
    <View style={styles.page}>
      <StatusBar barStyle="dark-content" />
      <Text accessibilityRole="header" style={styles.title}>Githot Lens</Text>
      <Text style={styles.subtitle}>Khung ứng dụng di động</Text>
      <Text style={styles.body}>Đã có lớp session Auth và kết nối API. Màn hình tài khoản, chat, tài liệu và lịch chưa được triển khai.</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', padding: 28, backgroundColor: '#f4f7fb' },
  title: { color: '#183c61', fontSize: 32, fontWeight: '700' },
  subtitle: { color: '#183c61', fontSize: 20, marginTop: 12 },
  body: { color: '#41566d', fontSize: 16, lineHeight: 25, marginTop: 18 },
});
