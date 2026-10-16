import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';

/** RN Android Modal already sets ADJUST_RESIZE. Do not apply a second height subtraction. */
export function CalendarDialog({ children, actions, onClose, savingLabel }: { children: ReactNode; actions?: ReactNode; onClose: () => void; savingLabel?: string }) {
  const theme = useTheme(), insets = useSafeAreaInsets(), { t } = usePreferences();
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then(value => { if (alive) setReduceMotion(Boolean(value)); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { alive = false; subscription?.remove(); };
  }, []);
  const dismiss = () => { if (!savingLabel) onClose(); };
  return <Modal transparent visible animationType="none" accessibilityLabel={t('Calendar dialog', 'Hộp thoại lịch')} onRequestClose={dismiss}>
    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <Pressable accessible={false} onPress={dismiss} style={{ position: 'absolute', inset: 0 }} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, justifyContent: 'center', paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, paddingHorizontal: 8 }} pointerEvents="box-none">
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 480, alignSelf: 'center', maxHeight: '100%', flexShrink: 1,
          borderRadius: 24, backgroundColor: theme.colors.surface }}>
          <View pointerEvents={savingLabel ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(savingLabel)} importantForAccessibility={savingLabel ? 'no-hide-descendants' : 'auto'} style={{ flexShrink: 1 }}>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 12, gap: 14 }}>{children}</ScrollView>
          {actions && <View style={{ padding: 12, gap: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' }}>{actions}</View>}
          </View>
          {savingLabel && <View style={{ position: 'absolute', inset: 0, borderRadius: 24, backgroundColor: theme.colors.surface, opacity: .97, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 }}>
            <ActivityIndicator animating={!reduceMotion} hidesWhenStopped={false} size="large" color={theme.colors.primary} accessibilityLabel={savingLabel} />
            <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', color: theme.colors.onSurface, fontWeight: '600' }}>{savingLabel}</Text>
          </View>}
        </View>
      </KeyboardAvoidingView>
    </View>
  </Modal>;
}
