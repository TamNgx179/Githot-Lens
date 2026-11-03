import type { NavigatorScreenParams } from '@react-navigation/native';
export type MainTabParams = { Chat: undefined; Documents: undefined; Calendar: undefined; Profile: undefined };
export type MainStackParams = { MainTabs: NavigatorScreenParams<MainTabParams> | undefined; EditProfile: undefined };
