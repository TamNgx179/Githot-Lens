import { View } from 'react-native';
import { useTheme } from 'react-native-paper';

export function ListLoading({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }}>
      {[64, 48, 58].map(width => (
        <View key={width} style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12,
          paddingHorizontal: 12, borderBottomWidth: 1, borderColor: colors.outlineVariant }}>
          <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surfaceVariant }} />
          <View style={{ flex: 1, gap: 7 }}>
            <View style={{ width: `${width}%`, height: 12, borderRadius: 6, backgroundColor: colors.surfaceVariant }} />
            <View style={{ width: '28%', height: 8, borderRadius: 4, backgroundColor: colors.surfaceVariant }} />
          </View>
        </View>
      ))}
    </View>
  );
}
