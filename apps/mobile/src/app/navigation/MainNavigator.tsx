import { Fragment, useEffect, useState } from 'react';
import { AppState, Keyboard, Pressable, ScrollView, View } from 'react-native';
import {
  NavigationContainer,
  DarkTheme,
  DefaultTheme,
} from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { MainStackParams } from './navigation.types';
import { EditProfileScreen } from '../../features/profile/screens/EditProfileScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Button,
  Card,
  Icon,
  IconButton,
  Text,
  useTheme,
} from 'react-native-paper';
import * as Notifications from 'expo-notifications';
import { ProfileScreen } from '../../features/profile/screens/ProfileScreen';
import { CalendarScreen } from '../../features/calendar/screens/CalendarScreen';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { refreshPushRegistration } from '../../features/notifications/services/push';
import { useResponsiveLayout } from '../../shared/layout/useResponsiveLayout';
import { KeyboardSafeDialog } from '../../shared/components/KeyboardSafeDialog';
import { NotchedTabSurface } from '../../shared/components/NotchedTabSurface';
import { navigationColors } from '../../shared/preferences/palette';
const Tabs = createBottomTabNavigator();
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
function FeatureScreen({ route }: { route: { name: string } }) {
  const { t } = usePreferences(),
    theme = useTheme();
  const layout = useResponsiveLayout();
  const name = route.name as keyof typeof names;
  const title =
    name === 'Chat'
      ? t('A clearer day starts here.', 'Một ngày rõ ràng hơn bắt đầu từ đây.')
      : name === 'Documents'
        ? t('Make room for your ideas.', 'Không gian cho ý tưởng của bạn.')
        : t('Your day, in focus.', 'Lịch trình trong tầm tay.');
  return (
    <ScrollView
      contentContainerStyle={{ padding: layout.gutter, paddingBottom: 24, gap: 20, width: '100%', maxWidth: 600, alignSelf: 'center' }}
    >
      <Text variant="labelLarge" style={{ color: theme.colors.primary }}>
        GITHOT LENS
      </Text>
      <Text variant="headlineLarge" style={{ fontWeight: '700' }}>
        {title}
      </Text>
      <Text style={{ color: theme.colors.onSurfaceVariant }}>
        {t(
          'Chat, understand, plan. At your own pace.',
          'Trò chuyện, hiểu và lên kế hoạch theo cách của bạn.',
        )}
      </Text>
      <Card
        mode="contained"
        style={{ backgroundColor: theme.colors.surface, borderRadius: 24 }}
      >
        <Card.Content
          style={{ paddingVertical: 40, alignItems: 'center', gap: 16 }}
        >
          <View
            style={{
              padding: 20,
              borderRadius: 30,
              backgroundColor: theme.colors.primaryContainer,
            }}
          >
            <Icon source={icons[name]} size={36} color={theme.colors.primary} />
          </View>
          <Text variant="titleLarge">{t(...names[name])}</Text>
          <Text
            style={{
              textAlign: 'center',
              color: theme.colors.onSurfaceVariant,
            }}
          >
            {t(
              'This feature is being built. Your profile and preferences are ready to use.',
              'Tính năng đang được phát triển. Bạn có thể sử dụng hồ sơ và các tùy chọn.',
            )}
          </Text>
        </Card.Content>
      </Card>
    </ScrollView>
  );
}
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
          'Choose a space. Creating chats, uploads and calendar drafts will be enabled when their features are ready.',
          'Chọn một không gian. Tạo chat, tải tài liệu và bản nháp lịch sẽ được bật khi nghiệp vụ hoàn thành.',
        )}</Text>
      </KeyboardSafeDialog>
    </>
  );
}
export function MainNavigator() {
  const theme = useTheme(),
    insets = useSafeAreaInsets(),
    [notification, setNotification] = useState(false),
    { t } = usePreferences();
  useEffect(() => {
    void refreshPushRegistration().catch(() => {});
    const rotation = Notifications.addPushTokenListener(() => {
      void refreshPushRegistration().catch(() => {});
    });
    // Payload IDs are not authorization: no automatic document read or calendar write.
    const sub = Notifications.addNotificationResponseReceivedListener(() =>
      setNotification(true),
    );
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          setNotification(true);
          void Notifications.clearLastNotificationResponseAsync();
        }
      })
      .catch(() => {});
    const foreground = Notifications.addNotificationReceivedListener(() =>
      setNotification(true),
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
          <Tabs.Screen name="Chat" component={FeatureScreen} />
          <Tabs.Screen name="Documents" component={FeatureScreen} />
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
