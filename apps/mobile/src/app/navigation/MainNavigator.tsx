import { glossyPrimary, surfaceDepth } from '../../shared/components/surface-depth';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Keyboard, useWindowDimensions, Pressable, View } from 'react-native';
import {
  NavigationContainer,
  DarkTheme,
  DefaultTheme,
  createNavigationContainerRef,
} from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { MainStackParams, MainTabParams } from './navigation.types';
import { EditProfileScreen } from '../../features/profile/screens/EditProfileScreen';
import { HelpScreen } from '../../features/help/screens/HelpScreen';
import { PolicyScreen } from '../../features/profile/screens/PolicyScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, IconButton, Text, useTheme,  } from 'react-native-paper';
import { Button } from '../../shared/components/DepthControls';
import * as Notifications from 'expo-notifications';
import { ProfileScreen } from '../../features/profile/screens/ProfileScreen';
import { ConnectedCalendarScreen as CalendarScreen } from '../ConnectedCalendarScreen';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { refreshPushRegistration } from '../../features/notifications/services/push';
import { KeyboardSafeDialog } from '../../shared/components/KeyboardSafeDialog';
import { FeatureRuntimeProvider, useLocalFeatures } from '../FeatureRuntimeProvider';
import { IntegratedChatScreen, IntegratedDocumentsScreen } from '../IntegratedFeatureScreens';
import { PushOpenRouter } from '../../features/notifications/services/push-open';
import { PushTargetProvider, usePushTarget } from '../../features/notifications/PushTargetProvider';
import { ZaloConfirmedSaver } from '../../features/zalo/components/ZaloConfirmedSaver';
import { ZaloLinkPrompt } from '../../features/zalo/components/ZaloLinkPrompt';
import { HeaderNotification } from '../../shared/components/ScreenHeader';
import { BackHeader } from '../../shared/components/BackHeader';
import { useNotificationInbox } from '../../features/notifications/useNotificationInbox';
import { useFeedback } from '../../shared/feedback/FeedbackProvider';
const Tabs = createBottomTabNavigator<MainTabParams>();
const Stack = createNativeStackNavigator<MainStackParams>();
const names = {
  Chat: ['Chat', 'Chat'],
  Documents: ['Documents', 'Tài liệu'],
  Calendar: ['Calendar', 'Lịch'],
  Profile: ['Profile', 'Hồ sơ'],
} as const;
const icons = {
  Chat: 'chat-outline',
  Documents: 'file-document-outline',
  Calendar: 'calendar-month-outline',
  Profile: 'account-outline',
} as const;
function BottomTabs({ state, navigation }: BottomTabBarProps) {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = usePreferences();
  const { width, fontScale } = useWindowDimensions();
  const availableWidth = Math.min(width - insets.left - insets.right - 24, 560);
  const twoRows = availableWidth / fontScale < 240;
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (keyboard) return null;

  return (
    <View style={{ backgroundColor: colors.background, paddingTop: 6,
      paddingLeft: insets.left + 12, paddingRight: insets.right + 12, paddingBottom: insets.bottom + 8 }}>
      <View accessibilityRole="tablist" style={{ width: '100%', maxWidth: 560, alignSelf: 'center',
        flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4, paddingVertical: 4,
        borderRadius: 32, backgroundColor: colors.surface, borderWidth: 1,
        borderColor: colors.outlineVariant, ...surfaceDepth(dark, 'navigation') }}>
        {state.routes.map((route, index) => {
          const selected = state.index === index;
          const name = route.name as keyof typeof names;
          const label = t(...names[name]);
          const color = selected ? colors.primary : colors.onSurfaceVariant;
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{ selected }}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              onPress={() => {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!selected && !event.defaultPrevented) navigation.navigate(route.name, route.params);
              }}
              style={({ pressed }) => ({ flexBasis: twoRows ? '50%' : 0, flexGrow: 1, minHeight: 52, minWidth: 48,
                alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 4,
                opacity: pressed ? 0.65 : 1 })}>
              <View style={{ width: 44, height: 28, alignItems: 'center', justifyContent: 'center' }}>
                <Icon source={icons[name]} size={21} color={color} />
              </View>
              <Text variant="labelSmall" style={{ alignSelf: 'stretch', color, fontWeight: selected ? '700' : '500', textAlign: 'center', paddingHorizontal: 3 }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function MainNavigator() {
  return <FeatureRuntimeProvider><PushTargetProvider><MainNavigationContent /></PushTargetProvider></FeatureRuntimeProvider>;
}
function MainNavigationContent() {
  const theme = useTheme(),
    insets = useSafeAreaInsets(),
    [notification, setNotification] = useState(false),
    { t, language } = usePreferences(),
    feedback = useFeedback(),
    pushTarget = usePushTarget(),
    navigationRef = useMemo(() => createNavigationContainerRef<MainStackParams>(), []),
    pendingTab = useRef<'Documents' | 'Calendar' | null>(null);
  const openTab = (screen: 'Documents' | 'Calendar') => {
    if (navigationRef.isReady()) navigationRef.navigate('MainTabs', { screen });
    else pendingTab.current = screen;
  };
  const openDocuments = () => openTab('Documents');
  // Content shared from another app is reviewed in Documents; nothing runs until the user confirms there.
  const { sharedFiles } = useLocalFeatures();
  useEffect(() => { if (sharedFiles) openDocuments(); }, [sharedFiles]);
  const inbox = useNotificationInbox(jobId => {
    pushTarget.focus(jobId);
    if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'Notifications') navigationRef.goBack();
    openDocuments();
  }, () => { if (navigationRef.isReady()) navigationRef.navigate('Notifications'); }, (draftId, single) => {
    pushTarget.focusDraft(draftId, single);
    if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'Notifications') navigationRef.goBack();
    openTab('Calendar');
  });
  const inboxHandlers = useRef(inbox);
  inboxHandlers.current = inbox;
  // Latest handlers for long-lived listeners (language can change while subscribed).
  const handlers = useRef({ openTab, push: pushTarget, notice: (message: string) => feedback.show(message, 'info'), t, language });
  handlers.current = { openTab, push: pushTarget, notice: (message: string) => feedback.show(message, 'info'), t, language };
  // Also after a language change, so the server writes notifications in the language of the app.
  useEffect(() => { void refreshPushRegistration(language).catch(() => {}); }, [language]);
  useEffect(() => {
    const rotation = Notifications.addPushTokenListener(() => {
      void refreshPushRegistration(handlers.current.language).catch(() => {});
    });
    // Payload IDs are not authorization: focus only a job this session holds, refetched with owner checks.
    const router = new PushOpenRouter({
      open: (target) => {
        const { openTab, push } = handlers.current;
        if (target.kind === 'zalo-draft') { inboxHandlers.current.markDraft(target.draftId); push.focusDraft(target.draftId, target.single); openTab('Calendar'); return; }
        void inboxHandlers.current.markPush(target.jobId); push.focus(target.jobId); openTab('Documents');
      },
      ready: (target) => {
        const { notice, push, t } = handlers.current;
        if (target.kind === 'zalo-draft') { push.draftArrived(); notice(t('New schedule from Zalo. Open Calendar to see it.', 'Có lịch mới từ Zalo. Mở Lịch để xem.')); return; }
        notice(t('A cloud result is ready. Open Documents to view it.', 'Đã xử lý xong. Mở Tài liệu để xem kết quả.'));
      },
      generic: () => setNotification(true),
    });
    const sub = Notifications.addNotificationResponseReceivedListener((response) =>
      router.response(response.notification.request.identifier, response.notification.request.content.data),
    );
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          router.response(response.notification.request.identifier, response.notification.request.content.data);
          void Notifications.clearLastNotificationResponseAsync();
        }
      })
      .catch(() => {});
    const foreground = Notifications.addNotificationReceivedListener((received) =>
      { router.received(received.request.content.data); void inboxHandlers.current.refresh(); },
    );
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshPushRegistration(handlers.current.language).catch(() => {});
      }
    });
    return () => {
      rotation.remove();
      sub.remove();
      foreground.remove();
      app.remove();
    };
  }, []);
  return (
    <HeaderNotification.Provider value={inbox.bell}><View
      style={{
        flex: 1,
        paddingTop: insets.top,
        backgroundColor: theme.colors.background,
      }}
    >
      <NavigationContainer
        ref={navigationRef}
        onReady={() => {
          const screen = pendingTab.current;
          if (screen) { pendingTab.current = null; openTab(screen); }
        }}
        theme={{
          ...(theme.dark ? DarkTheme : DefaultTheme),
          fonts: {
            regular: { ...theme.fonts.bodyMedium, fontWeight: theme.fonts.bodyMedium.fontWeight ?? 'normal' },
            medium: { ...theme.fonts.labelLarge, fontWeight: theme.fonts.labelLarge.fontWeight ?? 'normal' },
            bold: { ...theme.fonts.titleMedium, fontWeight: theme.fonts.titleMedium.fontWeight ?? 'normal' },
            heavy: { ...theme.fonts.headlineSmall, fontWeight: theme.fonts.headlineSmall.fontWeight ?? 'normal' },
          },
          colors: {
            ...(theme.dark ? DarkTheme : DefaultTheme).colors,
            background: theme.colors.background,
            card: theme.colors.surface,
            text: theme.colors.onSurface,
            primary: theme.colors.primary,
          },
        }}
      >
        <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
        <Stack.Screen name="MainTabs">{() => <Tabs.Navigator
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: 'transparent' },
            tabBarHideOnKeyboard: true,
          }}
          tabBar={(props) => <BottomTabs {...props} />}
        >
          <Tabs.Screen name="Chat" component={IntegratedChatScreen} />
          <Tabs.Screen name="Documents" component={IntegratedDocumentsScreen} />
          <Tabs.Screen name="Calendar" component={CalendarScreen} />
          <Tabs.Screen name="Profile" component={ProfileScreen} />
        </Tabs.Navigator>}</Stack.Screen>
        <Stack.Screen name="Notifications" options={({ navigation }) => ({
          headerShown: true,
          header: () => <BackHeader title={t('Notifications', 'Thông báo')} label={t('Back', 'Quay lại')} onBack={() => navigation.goBack()} />,
          title: t('Notifications', 'Thông báo'),
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.dark ? theme.colors.primary : glossyPrimary,
          headerShadowVisible: false,
          headerLeft: () => <IconButton icon="arrow-left" accessibilityLabel={t('Back', 'Quay lại')} onPress={() => navigation.goBack()} />,
        })}>{() => inbox.screen}</Stack.Screen>
        <Stack.Screen name="Help" component={HelpScreen} options={({ navigation }) => ({
          headerShown: true,
          header: () => <BackHeader title={t('Help & FAQ', 'Hướng dẫn & FAQ')} label={t('Back', 'Quay lại')} onBack={() => navigation.goBack()} />,
        })} />
        <Stack.Screen name="Policy" component={PolicyScreen} options={({ navigation, route }) => ({
          headerShown: true,
          header: () => <BackHeader title={route.params.policy === 'privacy' ? t('Privacy policy', 'Chính sách riêng tư') : t('Terms of use', 'Điều khoản sử dụng')}
            label={t('Back', 'Quay lại')} onBack={() => navigation.goBack()} />,
        })} />
        <Stack.Screen name="EditProfile" component={EditProfileScreen} options={({ navigation }) => ({
          headerShown: true,
          header: () => <BackHeader title={t('Edit profile', 'Sửa hồ sơ')} label={t('Back', 'Quay lại')} onBack={() => navigation.goBack()} />,
          title: t('Edit profile', 'Sửa hồ sơ'),
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.dark ? theme.colors.primary : glossyPrimary,
          headerShadowVisible: false,
          headerLeft: () => <IconButton icon="arrow-left" iconColor={theme.colors.primary} accessibilityLabel={t('Back', 'Quay lại')} onPress={() => navigation.goBack()} />,
        })} />
        </Stack.Navigator>
      </NavigationContainer>
      <ZaloLinkPrompt /><ZaloConfirmedSaver />
      <KeyboardSafeDialog visible={notification} busy={false} onClose={() => setNotification(false)}
        actions={<Button contentStyle={{ minHeight: 48 }} onPress={() => setNotification(false)}>{t('Got it', 'Đã hiểu')}</Button>}>
        <Text variant="titleLarge">{t('Lens update', 'Cập nhật Lens')}</Text>
        <Text>{t(
          'Open Documents to check your results. Push notifications do not grant access or change your calendar.',
          'Mở Tài liệu để kiểm tra kết quả. Thông báo không cấp quyền truy cập hoặc tự thay đổi lịch.',
        )}</Text>
      </KeyboardSafeDialog>
    </View></HeaderNotification.Provider>
  );
}
