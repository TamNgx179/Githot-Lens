import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import LottieView from 'lottie-react-native';
import { Icon, Text, useTheme } from 'react-native-paper';

export function DocumentProcessingIndicator({ label, compact = false }: { label: string; compact?: boolean }) {
  const [reduceMotion, setReduceMotion] = useState(true);
  const { colors } = useTheme();
  useEffect(() => {
    let active = true;
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then(value => {
      if (active) setReduceMotion(value);
    }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { active = false; subscription.remove(); };
  }, []);

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }}
      style={compact ? { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' } : { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
        borderRadius: 12, backgroundColor: colors.secondaryContainer }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
        {reduceMotion || Platform.OS === 'web'
          ? <Icon source="clock-outline" size={22} color={colors.onSecondaryContainer} />
          : <LottieView source={require('../../../../assets/documents/processing.json')} autoPlay loop
            style={{ width: 36, height: 36 }} />}
      </View>
      {!compact && <Text variant="bodyMedium" style={{ flex: 1, color: colors.onSecondaryContainer }}>{label}</Text>}
    </View>
  );
}
