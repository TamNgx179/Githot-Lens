import type { NavigatorScreenParams } from '@react-navigation/native';
export type MainTabParams = { Chat: undefined; Documents: { chatFileRequest?: string } | undefined; Calendar: { focusDate: string; visit: string } | undefined; Profile: undefined };
export type MainStackParams = { MainTabs: NavigatorScreenParams<MainTabParams> | undefined; EditProfile: undefined; Notifications: undefined; Help: undefined; Policy: { policy: 'privacy' | 'terms' } };
