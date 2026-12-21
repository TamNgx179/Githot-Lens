import { useEffect, useState } from 'react';
import { Modal, Pressable, View, useWindowDimensions } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { BackHeader } from '../../../shared/components/BackHeader';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { PolicyContent } from '../../profile/screens/PolicyScreen';
import { HelpScreen } from '../screens/HelpScreen';

/** Public offline help is usable even when sign-in or the network is unavailable. */
export function PublicHelpDialog({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const [policy, setPolicy] = useState<'privacy' | 'terms' | null>(null);
  const { t } = usePreferences(), { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  useEffect(() => { if (!visible) setPolicy(null); }, [visible]);
  const back = () => { if (policy) setPolicy(null); else onClose(); };
  return <Modal testID="public-help" visible={visible} animationType="none" onRequestClose={back}>
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={policy === 'privacy' ? t('Privacy policy', 'Chính sách riêng tư') : policy === 'terms' ? t('Terms of use', 'Điều khoản sử dụng') : t('Help & FAQ', 'Hướng dẫn & FAQ')}
        label={t('Back', 'Quay lại')} onBack={back} />
      {policy ? <PolicyContent policy={policy} /> : <>
        <View testID="public-help-policies" style={{ flexDirection: width < 360 || fontScale >= 1.5 ? 'column' : 'row', gap: 8, paddingHorizontal: 16, paddingTop: 8, maxWidth: 600, width: '100%', alignSelf: 'center' }}>
          {(['privacy', 'terms'] as const).map(kind => <Pressable key={kind} accessibilityRole="button"
            onPress={() => setPolicy(kind)} style={({ pressed }) => ({ flexGrow: 1, minHeight: 48,
              padding: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.outline,
              backgroundColor: pressed ? colors.surfaceVariant : colors.surface })}>
            <Text style={{ color: colors.primary, textAlign: 'center' }}>{kind === 'privacy' ? t('Privacy', 'Riêng tư') : t('Terms', 'Điều khoản')}</Text>
          </Pressable>)}
        </View><HelpScreen />
      </>}
    </View>
  </Modal>;
}
