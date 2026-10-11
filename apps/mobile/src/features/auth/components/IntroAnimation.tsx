import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { LottieStartup } from './LottieStartup';
import { useResponsiveLayout } from '../../../shared/layout/useResponsiveLayout';
export function IntroAnimation({ onDone }: { onDone: () => void }) {
  const layout = useResponsiveLayout();
  const [ready, setReady] = useState(false);
  const ended = useRef(false);
  const finish = useCallback(() => { if (!ended.current) { ended.current = true; onDone(); } }, [onDone]);
  useEffect(() => {
    let active = true;
    // A renderer failure must not block access to Auth.
    const timeout = setTimeout(finish, 3500);
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (active) { if (reduced) finish(); else setReady(true); }
    }).catch(() => { if (active) finish(); });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => { if (enabled) finish(); });
    return () => { active = false; clearTimeout(timeout); subscription.remove(); };
  }, [finish]);
  return <View style={styles.page} accessibilityLabel="Opening Githot Lens">
    <View style={[styles.art, { width: layout.introSize, height: layout.introSize }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {ready && <LottieStartup onDone={finish}/>}
    </View>
    <Text style={styles.brand}>Githot Lens<Text style={styles.dot}>.</Text></Text>
    <Text style={styles.caption}>A little clarity. A lot of possibility.</Text>
  </View>;
}
const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 16, backgroundColor: '#fff9f2', justifyContent: 'center', alignItems: 'center' },
  art: { width: 240, height: 240 }, brand: { textAlign: 'center', fontSize: 30, fontWeight: '800', color: '#352c28', letterSpacing: -1, marginTop: 16 },
  dot: { color: '#bf4f20' }, caption: { color: '#75665a', fontSize: 13, textAlign: 'center', marginTop: 12 },
});
