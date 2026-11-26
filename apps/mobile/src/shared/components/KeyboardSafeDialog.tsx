import { surfaceDepth } from './surface-depth';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from 'react-native-paper';

import { useResponsiveLayout } from '../layout/useResponsiveLayout';

/** Dialog có form: nội dung cuộn, actions nằm trong viewport đã tránh bàn phím. */
export function KeyboardSafeDialog({ visible, busy, onClose, children, actions, actionsLayout = 'adaptive', feedback, placement = 'center', inline = false }: {
  visible: boolean; busy: boolean; onClose: () => void; children: ReactNode; actions: ReactNode;
  actionsLayout?: 'adaptive' | 'row'; feedback?: ReactNode; placement?: 'center' | 'bottom'; inline?: boolean;
}) {
  const insets = useSafeAreaInsets(), theme = useTheme(), layout = useResponsiveLayout();
  const bottom = placement === 'bottom';
  if (inline && !visible) return null;
  const content = <View style={{ flex: 1, ...inline && { position: 'absolute', inset: 0, zIndex: 10 }, backgroundColor: 'rgba(0,0,0,0.45)' }}>
      <Pressable accessible={false} disabled={busy} onPress={onClose} style={{ position: 'absolute', inset: 0 }} />
      {/* Only pad actual overlap. Height mode feeds its own resized frame back into the IME calculation. */}
      <KeyboardAvoidingView pointerEvents="box-none" behavior="padding"
        style={{ flex: 1, justifyContent: bottom ? 'flex-end' : 'center', alignItems: 'center', paddingTop: insets.top + 12,
          paddingBottom: bottom ? 0 : insets.bottom + 12, paddingLeft: bottom ? insets.left : 0, paddingRight: bottom ? insets.right : 0 }}>
        <View accessibilityViewIsModal style={{ width: bottom ? '100%' : '94%', maxWidth: bottom ? 560 : 460,
          maxHeight: '100%', flexShrink: 1, ...surfaceDepth(theme.dark, 'dialog'), borderTopLeftRadius: 26, borderTopRightRadius: 26,
          borderBottomLeftRadius: bottom ? 0 : 26, borderBottomRightRadius: bottom ? 0 : 26,
          paddingBottom: bottom ? insets.bottom : 0, backgroundColor: theme.colors.surface,
          borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
          {bottom && <View accessible={false} style={{ alignSelf: 'center', marginTop: 12, width: 36,
            height: 4, borderRadius: 2, backgroundColor: theme.colors.outlineVariant }} />}
          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="none" contentContainerStyle={{ padding: layout.gutter, gap: 12 }}>
            {children}
          </ScrollView>
          {actions && <View style={{ padding: 12, gap: 8, flexShrink: 0, flexDirection: actionsLayout === 'row' ? 'row' : layout.compact ? 'column' : 'row', flexWrap: actionsLayout === 'row' ? 'nowrap' : 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>{actions}</View>}
        </View>
      </KeyboardAvoidingView>
      {feedback}
    </View>;
  return inline ? content : <Modal visible={visible} transparent animationType="none" onRequestClose={() => !busy && onClose()}>
    {content}
  </Modal>;
}
