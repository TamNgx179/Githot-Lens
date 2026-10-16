import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from 'react-native-paper';

import { useResponsiveLayout } from '../layout/useResponsiveLayout';

/** Dialog có form: nội dung cuộn, actions nằm trong viewport đã tránh bàn phím. */
export function KeyboardSafeDialog({ visible, busy, onClose, children, actions, actionsLayout = 'adaptive', feedback }: {
  visible: boolean; busy: boolean; onClose: () => void; children: ReactNode; actions: ReactNode;
  actionsLayout?: 'adaptive' | 'row'; feedback?: ReactNode;
}) {
  const insets = useSafeAreaInsets(), theme = useTheme(), layout = useResponsiveLayout();
  return <Modal visible={visible} transparent animationType="none" onRequestClose={() => !busy && onClose()}>
    <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <Pressable accessible={false} disabled={busy} onPress={onClose} style={{ position: 'absolute', inset: 0 }} />
      <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }}>
        <View accessibilityViewIsModal style={{ width: '94%', maxWidth: 460, maxHeight: '100%', flexShrink: 1, borderRadius: 24, backgroundColor: theme.colors.surface }}>
          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ padding: layout.gutter, gap: 16 }}>
            {children}
          </ScrollView>
          <View style={{ padding: 12, gap: 8, flexDirection: actionsLayout === 'row' ? 'row' : layout.compact ? 'column' : 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>{actions}</View>
        </View>
      </KeyboardAvoidingView>
      {feedback}
    </View>
  </Modal>;
}
