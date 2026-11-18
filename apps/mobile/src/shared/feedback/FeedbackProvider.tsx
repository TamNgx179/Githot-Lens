import { createContext, useContext, useEffect, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Icon, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreferences } from '../preferences/PreferencesProvider';
import { FeedbackStore } from './feedback-store';

const Context = createContext<FeedbackStore | null>(null);
/** Reuse app feedback, while supporting independently mounted feature screens. */
export function FeedbackBoundary({ children }: PropsWithChildren) {
  const existing = useContext(Context);
  return existing ? <>{children}</> : <FeedbackProvider>{children}</FeedbackProvider>;
}
export function FeedbackProvider({ children }: PropsWithChildren) {
  const [store] = useState(() => new FeedbackStore());
  useEffect(() => () => store.dispose(), [store]);
  return <Context.Provider value={store}>{children}<FeedbackNotice /></Context.Provider>;
}
export function useFeedback() {
  const store = useContext(Context);
  if (!store) throw new Error('FEEDBACK_PROVIDER_REQUIRED');
  return store;
}
/** Can also be hosted inside a native dialog, above its separate Android window. */
export function FeedbackNotice() {
  const store = useFeedback(), theme = useTheme(), insets = useSafeAreaInsets(), { width } = useWindowDimensions(), { t } = usePreferences();
  const notice = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!notice) return null;
  const error = notice.kind === 'error';
  const foreground = error ? theme.colors.onErrorContainer : theme.colors.onPrimaryContainer;
  return <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, right: Math.max(insets.right, 12), maxWidth: Math.min(260, width - insets.left - insets.right - 24), zIndex: 1000 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={notice.message} accessibilityLiveRegion="polite"
      accessibilityHint={t('Tap to dismiss notification', 'Chạm để đóng thông báo')} onPress={store.dismiss}
      hitSlop={{ top: 8, bottom: 8, left: 0, right: 0 }}
      style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 6, paddingHorizontal: 10, paddingVertical: 6, minHeight: 32,
        borderRadius: 12, backgroundColor: error ? theme.colors.errorContainer : theme.colors.primaryContainer,
        borderWidth: 1, borderColor: error ? theme.colors.error : theme.colors.outlineVariant, elevation: 2 }}>
      <Icon source={error ? 'close' : notice.kind === 'success' ? 'check' : 'information-outline'} size={16} color={foreground} />
      <Text accessible={false} style={{ flexShrink: 1, fontSize: 12, lineHeight: 18, color: foreground }}>{notice.message}</Text>
    </Pressable>
  </View>;
}
