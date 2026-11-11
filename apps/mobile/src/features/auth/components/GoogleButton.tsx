import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useResponsiveLayout } from '../../../shared/layout/useResponsiveLayout';
import { useTheme } from 'react-native-paper';
import { surfaceDepth } from '../../../shared/components/surface-depth';
export function GoogleButton({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  const { t } = usePreferences(), layout = useResponsiveLayout();
  const { fonts } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={t('Continue with Google', 'Tiếp tục với Google')} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, layout.compact && { minHeight: 48, marginTop: 4 },
      !pressed && !disabled && surfaceDepth(false, 'card'), (pressed || disabled) && { opacity: .65 }]}>
    <View style={styles.content}>
      <Image source={require('../../../../assets/auth/google-g.png')} style={styles.logo} resizeMode="contain" accessible={false}/>
      <Text style={[styles.text, { fontFamily: fonts.labelLarge.fontFamily, fontWeight: fonts.labelLarge.fontWeight }]}>{t('Continue with Google', 'Tiếp tục với Google')}</Text>
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  button: { minHeight: 56, borderRadius: 28, borderWidth: 1, borderColor: '#747775', backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center', marginTop: 8, paddingHorizontal: 16 },
  content: { flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: '100%', paddingVertical: 8 }, logo: { width: 20, height: 20 }, text: { flexShrink: 1, textAlign: 'center', fontSize: 14, fontWeight: '500', color: '#1f1f1f' },
});
