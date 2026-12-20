import React, { useSyncExternalStore } from 'react';
import { Alert, Linking } from 'react-native';
import { PaperProvider, Text } from 'react-native-paper';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SessionManager } from '../../auth/services/session-manager';
import { createAccountActions } from '../../../app/account-actions';
import { SecurityDialog } from '../components/SecurityDialog';
import { AuthScreen } from '../../auth/screens/AuthScreen';
import { FeedbackProvider } from '../../../shared/feedback/FeedbackProvider';
jest.mock('../../../app/auth-runtime',()=>({get authApi(){return mockApi;},get authManager(){return mockManager;},get accountActions(){return mockActions;}}));
jest.mock('../../auth/context/AuthProvider',()=>({useAuth:()=>({ ...require('react').useSyncExternalStore(mockManager.subscribe,mockManager.getSnapshot,mockManager.getSnapshot),manager:mockManager })}));
jest.mock('../../../shared/preferences/PreferencesProvider',()=>({usePreferences:()=>({language:mockVi?'vi':'en',t:(en:string,vi:string)=>mockVi?vi:en})}));
jest.mock('react-native-safe-area-context',()=>jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/AppIcon',()=>({AppIcon:()=>null}));
jest.mock('../../../app/navigation/MainNavigator',()=>({MainNavigator:()=>null}));
jest.mock('../../auth/services/auth-flow',()=>({...jest.requireActual('../../auth/services/auth-flow'),showAuthenticatedHome:()=>false}));
jest.mock('../../auth/services/google-sign-in',()=>({signInWithGoogle:jest.fn()}));
jest.mock('../../auth/components/LensIllustration',()=>({LensIllustration:()=>null}));
jest.mock('../../auth/components/IntroAnimation',()=>({IntroAnimation:()=>null}));
let mockManager:SessionManager,mockApi:any,mockActions:ReturnType<typeof createAccountActions>,mockVi=false;
let cleanupOwner:jest.Mock,storage:any;
const close=jest.fn();
function ProfileHarness({hasPassword=false}:{hasPassword?:boolean}) {
 const state=useSyncExternalStore(mockManager.subscribe,mockManager.getSnapshot,mockManager.getSnapshot);
 return state.user ? <SecurityDialog action="delete" hasPassword={hasPassword} onClose={close}/> : <Text>Signed out view</Text>;
}
const show=(children:React.ReactNode)=><PaperProvider settings={{icon:()=>null}}><FeedbackProvider>{children}</FeedbackProvider></PaperProvider>;
beforeEach(async()=>{
 mockVi=false;let saved:string|null=null;
 storage={get:async()=>saved,set:async(t:string)=>{saved=t;},clear:jest.fn(async()=>{saved=null;})};
 const tokens={accessToken:'synthetic',refreshToken:'synthetic-refresh',expiresIn:300,user:{id:'owner',email:'owner@example.invalid',roles:['user'] as ['user'],emailVerified:true}};
 mockApi={login:async()=>tokens,google:async()=>tokens,refresh:async()=>tokens,logout:async()=>({ok:true}),me:async()=>({...tokens.user,hasPassword:true}),deleteAccount:jest.fn(async()=>({ok:true}))};
 mockManager=new SessionManager(storage,mockApi);cleanupOwner=jest.fn(async()=>{});mockActions=createAccountActions(mockManager,mockApi,cleanupOwner);
 await mockManager.login({email:'synthetic',password:'synthetic'});
 jest.spyOn(Linking,'getInitialURL').mockResolvedValue(null);
});
afterEach(()=>{cleanup();jest.clearAllMocks();jest.restoreAllMocks();});
it('keeps pristine auth fields neutral on focus/blur, but validates edits and empty submission', async () => {
 await mockManager.logout();
 const login = jest.spyOn(mockManager, 'login');
 await render(show(<AuthScreen/>));
 const email = screen.getByLabelText('Email');
 await fireEvent(email, 'focus'); await fireEvent(email, 'blur');
 expect(screen.queryByText('Enter your email address.')).toBeNull();
 await fireEvent.changeText(email, 'invalid'); await fireEvent(email, 'blur');
 expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
 await fireEvent.changeText(email, 'valid@example.invalid');
 expect(screen.queryByText('Enter a valid email address.')).toBeNull();
 await fireEvent.changeText(email, ''); await fireEvent(email, 'blur');
 expect(screen.getByText('Enter your email address.')).toBeTruthy();
 await fireEvent.press(screen.getByRole('button', { name: 'Sign up' }));
 await fireEvent(screen.getByLabelText('Email'), 'blur');
 expect(screen.queryByText('Enter your email address.')).toBeNull();
 await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
 expect(screen.getByText('Enter your email address.')).toBeTruthy();
 expect(login).not.toHaveBeenCalled();
});
it('keeps destructive confirmation and Cancel without sending a request',async()=>{
 await render(show(<ProfileHarness/>));await screen.findByText('Delete account?');
 expect(screen.getByText(/Your Google account and device calendar events will be kept/)).toBeTruthy();
 expect(mockApi.deleteAccount).not.toHaveBeenCalled();await fireEvent.press(screen.getByRole('button',{name:'Cancel'}));
 expect(close).toHaveBeenCalledTimes(1);expect(mockApi.deleteAccount).not.toHaveBeenCalled();
});
it.each([false,true])('distinguishes pending server cleanup after account removal in Vietnamese=%s',async vietnamese=>{
 mockVi=vietnamese;mockApi.deleteAccount.mockResolvedValueOnce({ok:true,cleanup:{id:'a'.repeat(64),state:'pending'}});
 await render(show(<ProfileHarness/>));
 await fireEvent.press(screen.getByRole('button',{name:vietnamese?'Xóa tài khoản':'Delete account'}));
 await screen.findByText('Signed out view');
 expect(screen.getByRole('button',{name:vietnamese?'Đã xóa tài khoản. Đang dọn dữ liệu liên quan.':'Account deleted. Related data cleanup is pending.'})).toBeTruthy();
 expect(mockApi.deleteAccount).toHaveBeenCalledTimes(1);expect(cleanupOwner).toHaveBeenCalledWith('owner');
});
it.each([false,true])('announces success outside unmounted Profile dialog in Vietnamese=%s',async vietnamese=>{
 mockVi=vietnamese;await render(show(<ProfileHarness/>));
 await fireEvent.press(screen.getByRole('button',{name:vietnamese?'Xóa tài khoản':'Delete account'}));
 await screen.findByText('Signed out view');
 expect(screen.getByRole('button',{name:vietnamese?'Đã xóa tài khoản.':'Account deleted.'})).toBeTruthy();
 expect(mockApi.deleteAccount).toHaveBeenCalledTimes(1);expect(mockApi.deleteAccount).toHaveBeenCalledWith({},'synthetic');expect(cleanupOwner).toHaveBeenCalledTimes(1);
});
it('reports confirmed deletion and incomplete local cleanup instead of a failed server request',async()=>{
 cleanupOwner.mockRejectedValueOnce(new Error('synthetic local storage'));await render(show(<ProfileHarness/>));
 await fireEvent.press(screen.getByRole('button',{name:'Delete account'}));
 await screen.findByRole('button',{name:/Account deletion confirmed. Local cleanup is incomplete/});
 expect(screen.getByText('Signed out view')).toBeTruthy();expect(mockApi.deleteAccount).toHaveBeenCalledTimes(1);
 expect(screen.queryByText(/Check your password and connection/)).toBeNull();
});
it('server failure preserves signed-in confirmation and has no success notice or cleanup',async()=>{
 mockApi.deleteAccount.mockRejectedValueOnce(new Error('synthetic network'));await render(show(<ProfileHarness/>));
 await fireEvent.press(screen.getByRole('button',{name:'Delete account'}));
 await screen.findAllByText(/Could not delete your Lens account/);expect(screen.queryByText('Signed out view')).toBeNull();
 expect(screen.queryByRole('button',{name:'Account deleted.'})).toBeNull();expect(cleanupOwner).not.toHaveBeenCalled();
});
it('password account confirms deletion without rendering or sending a password',async()=>{
 await render(show(<ProfileHarness hasPassword/>));await fireEvent.press(screen.getByRole('button',{name:'Delete account'}));
 await screen.findByText('Signed out view');
 expect(screen.queryByLabelText('Current password')).toBeNull();
 expect(mockApi.deleteAccount).toHaveBeenCalledWith({},'synthetic');
});
it('backup Auth deletion uses the same root action and root feedback after profile disappears',async()=>{
 const confirmation=jest.spyOn(Alert,'alert');
 await render(show(<AuthScreen/>));await screen.findByRole('button',{name:'Delete account'});
 await fireEvent.press(screen.getByRole('button',{name:'Delete account'}));
 expect(screen.queryByLabelText('Current password')).toBeNull();
 await fireEvent.press(screen.getByRole('button',{name:'Delete account'}));
 expect(mockApi.deleteAccount).not.toHaveBeenCalled();
 const buttons=confirmation.mock.calls.at(-1)?.[2];
 await act(async()=>{buttons?.find(button=>button.style==='destructive')?.onPress?.();});
 await screen.findByRole('button',{name:'Account deleted.'});
 expect(cleanupOwner).toHaveBeenCalledWith('owner');expect(mockApi.deleteAccount).toHaveBeenCalledTimes(1);
});

it('Vietnamese failed deletion never asks a password account to enter a removed password field',async()=>{
 mockVi=true;mockApi.deleteAccount.mockRejectedValueOnce(new Error('synthetic offline'));
 await render(show(<ProfileHarness hasPassword/>));
 await fireEvent.press(screen.getByRole('button',{name:'Xóa tài khoản'}));
 await screen.findAllByText('Chưa xóa được tài khoản Lens. Kiểm tra kết nối hoặc đăng nhập lại Lens rồi thử lại.');
 expect(screen.queryByText(/Kiểm tra mật khẩu/)).toBeNull();expect(screen.queryByLabelText('Mật khẩu hiện tại')).toBeNull();
 expect(cleanupOwner).not.toHaveBeenCalled();
});
