import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
export function GoogleButton({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Continue with Google" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, (pressed || disabled) && { opacity: .65 }]}>
    <View style={styles.content}>
      <Image source={require('../../../../assets/auth/google-g.png')} style={styles.logo} resizeMode="contain" accessible={false}/>
      <Text style={styles.text}>Continue with Google</Text>
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  button: { minHeight: 56, borderRadius: 28, borderWidth: 1, borderColor: '#747775', backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center', marginTop: 8, paddingHorizontal: 16 },
  content: { flexDirection: 'row', alignItems: 'center', gap: 12 }, logo: { width: 20, height: 20 }, text: { fontSize: 14, fontWeight: '500', color: '#1f1f1f' },
});
