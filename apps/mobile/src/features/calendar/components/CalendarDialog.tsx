import { surfaceDepth } from '../../../shared/components/surface-depth';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { FeedbackNotice } from '../../../shared/feedback/FeedbackProvider';

/** Pad only actual IME overlap, including edge-to-edge Android modal windows. */
export function CalendarDialog({ children, actions, overlay, onOverlayClose, confirmation, onContinueEditing, onClose, savingLabel, revealBottom = false }: { children: ReactNode; actions?: ReactNode; overlay?: ReactNode; onOverlayClose?: () => void; confirmation?: ReactNode; onContinueEditing?: () => void; onClose: () => void; savingLabel?: string; revealBottom?: boolean }) {
  const theme = useTheme(), insets = useSafeAreaInsets(), { t } = usePreferences();
  const { height } = useWindowDimensions();
  const [availableHeight, setAvailableHeight] = useState<number | null>(null);
  const viewportHeight = Math.max(1, Math.min(height - insets.top - insets.bottom - 16, availableHeight ?? height));
  const [reduceMotion, setReduceMotion] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!revealBottom) return;
    const frame = requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [revealBottom]);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then(value => { if (alive) setReduceMotion(Boolean(value)); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { alive = false; subscription?.remove(); };
  }, []);
  const dismiss = () => { if (!savingLabel) { if (confirmation) onContinueEditing?.(); else if (overlay) onOverlayClose?.(); else onClose(); } };
  return <Modal transparent visible animationType="none" accessibilityLabel={t('Calendar dialog', 'Hộp thoại lịch')} onRequestClose={dismiss}>
    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <Pressable accessible={false} onPress={dismiss} style={{ position: 'absolute', inset: 0 }} />
      <KeyboardAvoidingView behavior="padding"
        style={{ flex: 1, justifyContent: 'center', paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, paddingHorizontal: 8 }} pointerEvents="box-none">
        <View onLayout={event => setAvailableHeight(Math.round(event.nativeEvent.layout.height))} style={{ flex: 1, width: '100%', justifyContent: 'center' }}>
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 480, alignSelf: 'center', maxHeight: viewportHeight, flexShrink: 1,
          borderRadius: 24, ...surfaceDepth(theme.dark, 'dialog'), backgroundColor: theme.colors.surface }}>
          <View pointerEvents={savingLabel || overlay || confirmation ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(savingLabel || overlay || confirmation)} importantForAccessibility={savingLabel || overlay || confirmation ? 'no-hide-descendants' : 'auto'} style={{ display: confirmation ? 'none' : 'flex', flexShrink: 1, minHeight: 0, borderRadius: 24, overflow: 'hidden' }}>
          <ScrollView ref={scrollRef} onContentSizeChange={() => { if (revealBottom) scrollRef.current?.scrollToEnd({ animated: false }); }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 12, paddingBottom: 20, gap: 14 }}>{children}</ScrollView>
          {actions && <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: theme.colors.outlineVariant, flexShrink: 0, gap: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' }}>{actions}</View>}
          </View>
          {confirmation && !savingLabel && <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 16 }}>{confirmation}</ScrollView>}
          {overlay && !savingLabel && <View accessibilityViewIsModal style={{ position: 'absolute', inset: 0, borderRadius: 24, justifyContent: 'center', padding: 12 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Dismiss event colors', 'Đóng bảng màu')} onPress={onOverlayClose} style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.18)', borderRadius: 24 }} />
            <View style={{ maxHeight: '100%', backgroundColor: theme.colors.surface, borderRadius: 16, ...surfaceDepth(theme.dark, 'dialog') }}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 12, gap: 10 }}>{overlay}</ScrollView>
            </View>
          </View>}
          {savingLabel && <View style={{ position: 'absolute', inset: 0, borderRadius: 24, backgroundColor: theme.colors.surface, opacity: .97, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 }}>
            <ActivityIndicator animating={!reduceMotion} hidesWhenStopped={false} size="large" color={theme.colors.primary} accessibilityLabel={savingLabel} />
            <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', color: theme.colors.onSurface, fontWeight: '600' }}>{savingLabel}</Text>
          </View>}
        </View>
        </View>
      </KeyboardAvoidingView>
      <FeedbackNotice />
    </View>
  </Modal>;
}
