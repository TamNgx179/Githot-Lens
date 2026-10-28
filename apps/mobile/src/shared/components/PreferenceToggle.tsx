import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Svg, { Circle, ClipPath, Defs, G, Path, Rect } from 'react-native-svg';
import { toggleColors as c } from '../preferences/palette';

// Appearance, language and notifications use exactly the same track and thumb geometry.
const toggleSize = { width: 68, height: 32, thumb: 26, travel: 34 } as const;

function Flag({ vietnam }: { vietnam: boolean }) {
  const clip = `flag${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return <Svg width={26} height={26} viewBox="0 0 32 32">
    <Defs><ClipPath id={clip}><Circle cx={16} cy={16} r={16} /></ClipPath></Defs>
    <G clipPath={`url(#${clip})`}>
      <Rect width={32} height={32} fill={vietnam ? c.vietnamRed : c.flagBlue} />
      {vietnam ? <Path d="M16 6 L18.4 13.1 L26 13.1 L19.8 17.5 L22.2 24.7 L16 20.3 L9.8 24.7 L12.2 17.5 L6 13.1 L13.6 13.1 Z" fill={c.vietnamYellow} /> : <>
        <Path d="M0 0 L32 32 M32 0 L0 32" stroke={c.cloud} strokeWidth={8} />
        <Path d="M0 0 L32 32 M32 0 L0 32" stroke={c.flagRed} strokeWidth={3} />
        <Path d="M16 0 V32 M0 16 H32" stroke={c.cloud} strokeWidth={11} />
        <Path d="M16 0 V32 M0 16 H32" stroke={c.flagRed} strokeWidth={6} />
      </>}
    </G>
  </Svg>;
}

function Sky({ night }: { night: boolean }) {
  return <Svg width={toggleSize.width} height={toggleSize.height} viewBox="0 0 84 40">
    <Rect width={84} height={40} fill={night ? c.night : c.sky} />
    <Circle cx={16} cy={20} r={38} fill={night ? c.nightLayer : c.skyLayer} opacity={.6} />
    {night ? <G fill={c.cloud}>
      <Path d="M14 9 L15 12 L18 13 L15 14 L14 17 L13 14 L10 13 L13 12 Z" />
      <Path d="M32 21 L33 23 L35 24 L33 25 L32 27 L31 25 L29 24 L31 23 Z" />
      <Circle cx={24} cy={7} r={1} /><Circle cx={9} cy={29} r={1} /><Circle cx={39} cy={11} r={1} />
    </G> : <G fill={c.cloud}>
      <Circle cx={84} cy={24} r={14} /><Circle cx={70} cy={35} r={11} /><Circle cx={57} cy={40} r={9} />
      <Path d="M45 40 Q52 30 58 40 H84 Z" />
    </G>}
  </Svg>;
}

/** A single accessible switch; tap or slide. Visual details do not become extra focus stops. */
export function PreferenceToggle({ checked, onChange, label, values, kind, disabled = false }: {
  checked: boolean; onChange: (checked: boolean) => void; label: string;
  values: readonly [string, string]; kind: 'appearance' | 'language' | 'notification'; disabled?: boolean;
}) {
  const theme = useTheme(), [reduced, setReduced] = useState(true);
  const position = useRef(new Animated.Value(checked ? 1 : 0)).current;
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduced(value); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { alive = false; sub.remove(); };
  }, []);
  useEffect(() => {
    const animation = Animated.timing(position, { toValue: checked ? 1 : 0, duration: reduced ? 0 : 240,
      easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start(); return () => animation.stop();
  }, [checked, reduced, position]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => !disabled && Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderRelease: (_, gesture) => { if (!disabled && Math.abs(gesture.dx) > 8) onChange(gesture.dx > 0); },
    onPanResponderTerminationRequest: () => true,
  }), [onChange, disabled]);
  return <Pressable {...pan.panHandlers} disabled={disabled} accessibilityRole="switch" accessibilityLabel={label}
    accessibilityState={{ checked, disabled }} accessibilityValue={{ text: values[checked ? 1 : 0] }}
    onPress={() => onChange(!checked)} style={({ pressed }) => [styles.target, { opacity: disabled ? .45 : pressed ? .8 : 1 }]}>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.track, { backgroundColor: kind === 'notification' ? checked ? theme.colors.primary : theme.colors.outline : theme.colors.surfaceVariant, borderColor: theme.colors.outlineVariant }]}>
      {kind === 'appearance' ? <>
        <View style={StyleSheet.absoluteFill}><Sky night={false} /></View>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: position }]}><Sky night /></Animated.View>
      </> : kind === 'language' ? <View style={[StyleSheet.absoluteFill, { justifyContent: 'center', alignItems: checked ? 'flex-start' : 'flex-end', paddingHorizontal: 8 }]}>
        <Text style={{ color: theme.colors.onSurfaceVariant, fontSize: 11, fontWeight: '700' }}>{checked ? 'VN' : 'EN'}</Text>
      </View> : null}
      <Animated.View style={[styles.thumb, { backgroundColor: kind === 'appearance' ? checked ? c.moon : c.sun : theme.colors.surface,
        transform: [{ translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, toggleSize.travel] }) }] }]}>
        {kind === 'language' ? <Flag vietnam={checked} /> : kind === 'appearance' && checked ? <Svg width={26} height={26} viewBox="0 0 32 32">
          <Circle cx={12} cy={12} r={3} fill={c.crater} /><Circle cx={21} cy={21} r={5} fill={c.crater} /><Circle cx={23} cy={10} r={2} fill={c.crater} />
        </Svg> : null}
      </Animated.View>
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: 72, minHeight: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  track: { width: toggleSize.width, height: toggleSize.height, borderRadius: toggleSize.height / 2, borderWidth: 1, overflow: 'hidden' },
  thumb: { position: 'absolute', left: 3, top: 2, width: toggleSize.thumb, height: toggleSize.thumb, borderRadius: toggleSize.thumb / 2, elevation: 2 },
});
