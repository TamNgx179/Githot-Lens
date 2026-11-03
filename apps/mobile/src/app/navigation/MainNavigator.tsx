import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, View } from 'react-native';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Button,
  Icon,
  IconButton,
  Text,
  useTheme,
} from 'react-native-paper';
import * as Notifications from 'expo-notifications';
import { ProfileScreen } from '../../features/profile/screens/ProfileScreen';
import { ConnectedCalendarScreen as CalendarScreen } from '../ConnectedCalendarScreen';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { refreshPushRegistration } from '../../features/notifications/services/push';
import { useResponsiveLayout } from '../../shared/layout/useResponsiveLayout';
import { KeyboardSafeDialog } from '../../shared/components/KeyboardSafeDialog';
import { NotchedTabSurface } from '../../shared/components/NotchedTabSurface';
import { navigationColors } from '../../shared/preferences/palette';
import { FeatureRuntimeProvider } from '../FeatureRuntimeProvider';
import { IntegratedChatScreen, IntegratedDocumentsScreen } from '../IntegratedFeatureScreens';
import { PushOpenRouter } from '../../features/notifications/services/push-open';
import { PushTargetProvider, usePushTarget } from '../../features/notifications/PushTargetProvider';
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
  const theme = useTheme(),
    insets = useSafeAreaInsets(),
    { t } = usePreferences(),
    [create, setCreate] = useState(false);
  const layout = useResponsiveLayout();
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () =>
      setKeyboard(true),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboard(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  if (keyboard) return null;
  return (
    <>
      <View
        style={{
          width: '100%',
          backgroundColor: 'transparent',
          flexDirection: 'row',
          paddingLeft: insets.left + 8,
          paddingRight: insets.right + 8,
          minHeight: 78,
          paddingTop: 22,
          paddingBottom: insets.bottom + 8,
          alignItems: 'flex-start',
        }}
      >
        <NotchedTabSurface color={theme.dark ? navigationColors.dark : navigationColors.light} outlineColor={theme.colors.outlineVariant} centerOffset={(insets.left - insets.right) / 2} />
        {state.routes.map((route, index) => {
          const selected = state.index === index,
            name = route.name as keyof typeof names;
          const tab = (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={t(...names[name])}
              accessibilityState={{ selected }}
              onLongPress={() =>
                navigation.emit({ type: 'tabLongPress', target: route.key })
              }
              onPress={() => {
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!selected && !event.defaultPrevented)
                  navigation.navigate(route.name);
              }}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 48,
                minHeight: 48,
                justifyContent: 'flex-start',
                alignItems: 'center',
                gap: 2,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View style={{ height: 24, justifyContent: 'center', alignItems: 'center' }}><Icon
                source={icons[name]}
                size={24}
                color={
                  selected
                    ? theme.colors.primary
                    : theme.colors.onSurfaceVariant
                }
              /></View>
              {layout.tabLabelVisible && <Text
                style={{
                  textAlign: 'center',
                  flexShrink: 1,
                  fontSize: 10,
                  lineHeight: 14,
                  fontWeight: '500',
                  color: selected
                    ? theme.colors.primary
                    : theme.colors.onSurfaceVariant,
                }}
              >
                {t(...names[name])}
              </Text>}
            </Pressable>
          );
          return index === 2 ? (
            <Fragment key={route.key}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Create new', 'Tạo mới')}
                onPress={() => setCreate(true)}
                style={({ pressed }) => ({
                  flex: 1,
                  minWidth: 48,
                  minHeight: 48,
                  gap: 2,
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View style={{ height: 24, justifyContent: 'center', alignItems: 'center' }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.colors.primary, justifyContent: 'center', alignItems: 'center' }}>
                    <Icon source="plus" size={26} color={theme.colors.onPrimary} />
                  </View>
                </View>
                {layout.tabLabelVisible && <View style={{ height: 14 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
              </Pressable>
              {tab}
            </Fragment>
          ) : (
            tab
          );
        })}
      </View>
      <KeyboardSafeDialog visible={create} busy={false} onClose={() => setCreate(false)}
        actions={<View style={{ width: '100%' }}>
          {(['Chat', 'Documents', 'Calendar'] as const).map((name) => (
              <Button
                key={name}
                icon={icons[name]}
                onPress={() => {
                  setCreate(false);
                  navigation.navigate(name);
                }}
              >
                {t(...names[name])}
              </Button>
            ))}
</View>}>
        <Text variant="titleLarge">{t('Start something new', 'Bắt đầu điều mới')}</Text>
        <Text>{t(
          'Choose Chat, local documents or Calendar. Sending content to AI always requires your confirmation.',
          'Chọn Chat, tài liệu local hoặc Lịch. Gửi nội dung tới AI luôn cần bạn xác nhận.',
        )}</Text>
      </KeyboardSafeDialog>
    </>
  );
}
export function MainNavigator() {
  return <FeatureRuntimeProvider><PushTargetProvider><MainNavigationContent /></PushTargetProvider></FeatureRuntimeProvider>;
}
function MainNavigationContent() {
  const theme = useTheme(),
    insets = useSafeAreaInsets(),
    [notification, setNotification] = useState(false),
    { t } = usePreferences(),
    feedback = useFeedback(),
    pushTarget = usePushTarget(),
    navigationRef = useMemo(() => createNavigationContainerRef<MainStackParams>(), []),
    pendingDocuments = useRef(false);
  const openDocuments = () => {
    if (navigationRef.isReady()) navigationRef.navigate('MainTabs', { screen: 'Documents' });
    else pendingDocuments.current = true;
  };
  // Latest handlers for long-lived listeners (language can change while subscribed).
  const handlers = useRef({ openDocuments, focus: pushTarget.focus, notice: (message: string) => feedback.show(message, 'info'), t });
  handlers.current = { openDocuments, focus: pushTarget.focus, notice: (message: string) => feedback.show(message, 'info'), t };
  useEffect(() => {
    void refreshPushRegistration().catch(() => {});
    const rotation = Notifications.addPushTokenListener(() => {
      void refreshPushRegistration().catch(() => {});
    });
    // Payload IDs are not authorization: focus only a job this session holds, refetched with owner checks.
    const router = new PushOpenRouter({
      open: (target) => { handlers.current.focus(target.jobId); handlers.current.openDocuments(); },
      ready: () => handlers.current.notice(handlers.current.t(
        'A cloud result is ready. Open Documents to view it.',
        'Kết quả xử lý cloud đã sẵn sàng. Mở Tài liệu để xem.',
      )),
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
      router.received(received.request.content.data),
    );
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshPushRegistration().catch(() => {});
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
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        backgroundColor: theme.colors.background,
      }}
    >
      <NavigationContainer
        ref={navigationRef}
        onReady={() => {
          if (pendingDocuments.current) { pendingDocuments.current = false; openDocuments(); }
        }}
        theme={{
          ...(theme.dark ? DarkTheme : DefaultTheme),
          colors: {
            ...(theme.dark ? DarkTheme : DefaultTheme).colors,
            background: theme.colors.background,
            card: theme.colors.surface,
            text: theme.colors.onSurface,
            primary: theme.colors.primary,
          },
        }}
      >
        <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.background } }}>
        <Stack.Screen name="MainTabs">{() => <Tabs.Navigator
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: theme.colors.background },
            tabBarHideOnKeyboard: true,
          }}
          tabBar={(props) => <BottomTabs {...props} />}
        >
          <Tabs.Screen name="Chat" component={IntegratedChatScreen} />
          <Tabs.Screen name="Documents" component={IntegratedDocumentsScreen} />
          <Tabs.Screen name="Calendar" component={CalendarScreen} />
          <Tabs.Screen name="Profile" component={ProfileScreen} />
        </Tabs.Navigator>}</Stack.Screen>
        <Stack.Screen name="EditProfile" component={EditProfileScreen} options={({ navigation }) => ({
          headerShown: true,
          title: t('Edit profile', 'Sửa hồ sơ'),
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.colors.onSurface,
          headerShadowVisible: false,
          headerLeft: () => <IconButton icon="arrow-left" iconColor={theme.colors.primary} accessibilityLabel={t('Back', 'Quay lại')} onPress={() => navigation.goBack()} />,
        })} />
        </Stack.Navigator>
      </NavigationContainer>
      <KeyboardSafeDialog visible={notification} busy={false} onClose={() => setNotification(false)}
        actions={<Button contentStyle={{ minHeight: 48 }} onPress={() => setNotification(false)}>{t('Got it', 'Đã hiểu')}</Button>}>
        <Text variant="titleLarge">{t('Lens update', 'Cập nhật Lens')}</Text>
        <Text>{t(
          'Open Documents to check your results. Push notifications do not grant access or change your calendar.',
          'Mở Tài liệu để kiểm tra kết quả. Thông báo không cấp quyền truy cập hoặc tự thay đổi lịch.',
        )}</Text>
      </KeyboardSafeDialog>
    </View>
  );
}
