import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { AppIcon, type AppIconName } from './AppIcon';
import { useResponsiveLayout } from '../layout/useResponsiveLayout';
export function AnimatedChoice<T extends string>({ value, onChange, label, choices }: {
  value: T; onChange: (value: T) => void; label: string;
  choices: readonly [{ value: T; label: string; icon?: AppIconName }, { value: T; label: string; icon?: AppIconName }];
}) {
  const theme = useTheme(), [width, setWidth] = useState(0), [reduced, setReduced] = useState(true);
  const layout = useResponsiveLayout();
  const position = useRef(new Animated.Value(value === choices[1].value ? 1 : 0)).current;
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (active) setReduced(v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { active = false; sub.remove(); };
  }, []);
  useEffect(() => {
    const animation = Animated.timing(position, {
      toValue: value === choices[1].value ? 1 : 0, duration: reduced ? 0 : 220,
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [value, choices[1].value, reduced, position]);
  return <View accessibilityLabel={label} style={[styles.track, { backgroundColor: theme.colors.surfaceVariant }]}
    onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    {width > 0 && <Animated.View pointerEvents="none" style={[styles.thumb, {
      width: (width - 8) / 2, backgroundColor: theme.colors.surface,
      transform: [{ translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, (width - 8) / 2] }) }],
    }]} />}
    {choices.map(choice => <Pressable key={choice.value} accessibilityRole="radio"
      accessibilityLabel={`${label}: ${choice.label}`} accessibilityState={{ checked: value === choice.value }}
      onPress={() => onChange(choice.value)} style={({ pressed }) => [styles.option, { paddingHorizontal: layout.compact ? 4 : 8, paddingVertical: 4, flexDirection: layout.largeText ? 'column' : 'row', opacity: pressed ? .65 : 1 }]}>
      {choice.icon && <AppIcon name={choice.icon} size={layout.compact ? 17 : 19} color={value === choice.value ? theme.colors.primary : theme.colors.onSurfaceVariant} />}
      <Text variant="labelLarge" style={{ flexShrink: 1, fontSize: layout.compact ? 13 : 14, textAlign: 'center', color: value === choice.value ? theme.colors.primary : theme.colors.onSurfaceVariant }}>{choice.label}</Text>
    </Pressable>)}
  </View>;
}
const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 18, padding: 4, position: 'relative' },
  thumb: { position: 'absolute', left: 4, top: 4, bottom: 4, borderRadius: 14, elevation: 2 },
  option: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 8 },
});
