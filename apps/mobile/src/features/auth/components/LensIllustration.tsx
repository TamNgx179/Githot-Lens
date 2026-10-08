import { Image, StyleSheet, View } from 'react-native';
/** Original bundled illustration: available offline, no remote image requests. */
export function LensIllustration({ fullBleed = false }: { fullBleed?: boolean }) {
  return <View style={[styles.frame, fullBleed && { borderRadius: 0 }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Image source={require('../../../../assets/auth/lens-hero.png')} resizeMode="cover" style={styles.image} accessible={false}/>
  </View>;
}
const styles = StyleSheet.create({ frame: { flex: 1, width: '100%', borderRadius: 24, overflow: 'hidden', backgroundColor: '#ffc391' }, image: { width: '100%', height: '100%' } });
