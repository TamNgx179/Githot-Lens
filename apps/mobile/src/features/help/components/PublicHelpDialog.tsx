import { useEffect, useState } from 'react';
import { Modal, View } from 'react-native';
import { useTheme } from 'react-native-paper';
import { BackHeader } from '../../../shared/components/BackHeader';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { PolicyContent } from '../../profile/screens/PolicyScreen';
import { HelpScreen } from '../screens/HelpScreen';

/** Public offline help is usable even when sign-in or the network is unavailable. */
export function PublicHelpDialog({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const [policy, setPolicy] = useState<'privacy' | 'terms' | null>(null);
  const { t } = usePreferences(), { colors } = useTheme();
  useEffect(() => { if (!visible) setPolicy(null); }, [visible]);
  const back = () => { if (policy) setPolicy(null); else onClose(); };
  return <Modal testID="public-help" visible={visible} animationType="none" onRequestClose={back}>
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={policy === 'privacy' ? t('Privacy policy', 'Chính sách riêng tư') : policy === 'terms' ? t('Terms of use', 'Điều khoản sử dụng') : t('Help & FAQ', 'Hướng dẫn & FAQ')}
        label={t('Back', 'Quay lại')} onBack={back} />
      {policy ? <PolicyContent policy={policy} /> : <>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 8, maxWidth: 600, width: '100%', alignSelf: 'center' }}>
          <Button mode="outlined" icon="shield-check-outline" style={{ flex: 1 }} onPress={() => setPolicy('privacy')}>{t('Privacy', 'Riêng tư')}</Button>
          <Button mode="outlined" icon="file-document-outline" style={{ flex: 1 }} onPress={() => setPolicy('terms')}>{t('Terms', 'Điều khoản')}</Button>
        </View><HelpScreen />
      </>}
    </View>
  </Modal>;
}
