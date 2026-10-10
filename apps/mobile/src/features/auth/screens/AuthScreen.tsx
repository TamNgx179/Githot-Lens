import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text as NativeText, TextInput, View, useWindowDimensions } from 'react-native';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { translateAuth } from '../../../shared/preferences/auth-copy';
import { useTheme } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { authApi, authManager } from '../../../app/auth-runtime';
import { authMessage, readAuthAction, validateFields, showAuthenticatedHome } from '../services/auth-flow';
import { MainNavigator } from '../../../app/navigation/MainNavigator';
import { signInWithGoogle } from '../services/google-sign-in';
import { useAuth } from '../context/AuthProvider';
import { LensIllustration } from '../components/LensIllustration';
import { IntroAnimation } from '../components/IntroAnimation';
import { EyeIcon, FieldIcon } from '../components/AuthIcons';
import { AppIcon } from '../../../shared/components/AppIcon';
import { GoogleButton } from '../components/GoogleButton';
import type { UserProfile } from '../types/auth.types';
type Mode = 'login' | 'register' | 'forgot' | 'verify' | 'reset' | 'account' | 'change' | 'delete';
function Text(props: ComponentProps<typeof NativeText>) {
  const { language } = usePreferences();
  const theme = useTheme(), color = StyleSheet.flatten(props.style)?.color;
  const darkColor = theme.dark && typeof color === 'string' ? ({ '#292725': theme.colors.onSurface, '#382a23': theme.colors.onSurface, '#7b6b5e': theme.colors.onSurfaceVariant, '#77716b': theme.colors.onSurfaceVariant, '#5e4f43': theme.colors.onSurfaceVariant, '#a8461b': theme.colors.primary } as Record<string, string>)[color] : undefined;
  return <NativeText {...props} style={[props.style, darkColor ? { color: darkColor } : undefined]}>{typeof props.children === 'string' ? translateAuth(props.children, language) : props.children}</NativeText>;
}
const copy: Record<Mode, [string, string, string]> = {
  login: ['Welcome back', '', 'Log in'], register: ['Create your account', '', 'Create account'],
  forgot: ['Forgot your password?', 'Enter your email to request a reset link.', 'Send reset link'], verify: ['Check your inbox.', 'Open the verification link in your email to continue.', 'Resend email'],
  reset: ['A fresh start.', 'Choose a new password.', 'Reset password'], account: ['Your account.', 'Manage your identity and signed-in devices.', ''],
  change: ['Change your password.', 'You will need to sign in again on all devices.', 'Save password'], delete: ['Delete your account?', 'Delete your current account data. This cannot be undone.', 'Delete account'],
};
function Button({ title, onPress, busy = false, secondary = false, danger = false }: { title: string; onPress: () => void; busy?: boolean; secondary?: boolean; danger?: boolean }) {
  const { language } = usePreferences();
  const theme = useTheme();
  title = translateAuth(title, language);
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={onPress}
    style={({ pressed }) => [styles.button, secondary && styles.secondary, danger && styles.danger, { backgroundColor: secondary ? theme.colors.surface : danger ? theme.colors.error : theme.colors.primary, borderColor: theme.colors.outlineVariant }, (pressed || busy) && { opacity: .65 }]}>
    {busy ? <ActivityIndicator color={secondary ? theme.colors.onSurface : theme.colors.onPrimary}/> : <Text style={[styles.buttonText, { color: secondary ? theme.colors.onSurface : danger ? theme.colors.onError : theme.colors.onPrimary }]}>{title}</Text>}
  </Pressable>;
}
function Field({ label, value, onChange, password = false, email = false, disabled = false }: { label: string; value: string; onChange: (value: string) => void; password?: boolean; email?: boolean; disabled?: boolean }) {
  const { language } = usePreferences();
  label = translateAuth(label, language);
  const theme = useTheme();
  const [visible, setVisible] = useState(false), [focused, setFocused] = useState(false);
  return <View style={styles.field}><View style={[styles.inputRow, theme.dark && { backgroundColor: theme.colors.surfaceVariant, borderColor: theme.colors.outline }, focused && { borderColor: theme.colors.primary }]}>
    <View style={styles.fieldIcon} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><FieldIcon email={email}/></View>
    <TextInput accessibilityLabel={label} editable={!disabled} value={value} onChangeText={onChange} secureTextEntry={password && !visible} autoCapitalize="none" autoCorrect={false}
      keyboardType={email ? 'email-address' : 'default'} textContentType={email ? 'emailAddress' : password ? 'password' : 'none'} maxLength={email ? 254 : 128}
      placeholder={label} placeholderTextColor={theme.dark ? theme.colors.onSurfaceVariant : '#827e79'} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={[styles.input, theme.dark && { color: theme.colors.onSurface }]}/>
    {password && <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'} accessibilityState={{ disabled, expanded: visible }} onPress={() => setVisible(!visible)} style={styles.eye}><EyeIcon hidden={!visible}/></Pressable>}
  </View></View>;
}
export function AuthRoot() {
  const [intro, setIntro] = useState(true), finish = useCallback(() => setIntro(false), []);
  // Root màn hình Auth luôn mount để link cold/warm start không bị bỏ lỡ trong splash.
  return <View style={{ flex: 1 }}><View style={{ flex: 1 }} pointerEvents={intro ? 'none' : 'auto'} accessibilityElementsHidden={intro} importantForAccessibility={intro ? 'no-hide-descendants' : 'auto'}><AuthScreen/></View>{intro && <View style={StyleSheet.absoluteFill}><IntroAnimation onDone={finish}/></View>}</View>;
}
export function AuthScreen() {
  return authManager ? <SessionScreen/> : <AuthView profile={null} sessionStatus="preview"/>;
}
function SessionScreen() {
  const { user, status } = useAuth();
  const [actionUrl, setActionUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const accept = (url: string) => { if (active && readAuthAction(url)) setActionUrl(url); };
    void Linking.getInitialURL().then(url => { if (url) accept(url); });
    const subscription = Linking.addEventListener('url', event => accept(event.url));
    return () => { active = false; subscription.remove(); };
  }, []);
  return showAuthenticatedHome(status, user, Boolean(actionUrl)) ? <MainNavigator/> : <AuthView profile={user} sessionStatus={status} actionUrl={actionUrl} onActionHandled={() => setActionUrl(null)}/>;
}
function AuthView({ profile, sessionStatus, actionUrl, onActionHandled }: { profile: UserProfile | null; sessionStatus: string; actionUrl?: string | null; onActionHandled?: () => void }) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const [mode, setMode] = useState<Mode>('login'), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState(''), [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [linkToken, setLinkToken] = useState('');
  const [hasPassword, setHasPassword] = useState<boolean | null>(null), [reauthToken, setReauthToken] = useState('');
  const lock = useRef(false), mounted = useRef(true), identity = useRef(profile?.id);
  identity.current = profile?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const changeMode = (next: Mode) => { setMode(next); setPassword(''); setConfirm(''); setCurrent(''); setReauthToken(''); setError(''); setNotice(''); if (next !== 'reset' && next !== 'verify') setLinkToken(''); };
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    const owner = identity.current;
    try { if (!authApi || !authManager) throw new Error('API_NOT_CONFIGURED'); await action(); }
    catch (cause) { if (mounted.current && identity.current === owner) setError(authMessage(cause)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => {
    if (profile) {
      changeMode('account'); setEmail(profile.email); setHasPassword(null);
      const owner = profile.id;
      void authManager!.authorized(token => authApi!.me(token)).then(user => { if (mounted.current && identity.current === user.id) setHasPassword(Boolean(user.hasPassword)); }).catch(cause => { if (mounted.current && identity.current === owner) setError(authMessage(cause)); });
    } else { changeMode('login'); setHasPassword(null); }
  }, [profile?.id]);
  useEffect(() => {
    const accept = (url: string) => {
      const action = readAuthAction(url);
      if (!action) return;
      setPassword(''); setConfirm(''); setReauthToken(''); setError(''); setNotice(''); setLinkToken(action.token);
      setMode(action.purpose === 'verify-email' ? 'verify' : 'reset');
    };
    if (actionUrl) accept(actionUrl);
    else void Linking.getInitialURL().then(url => { if (url && mounted.current) accept(url); });
    const subscription = Linking.addEventListener('url', event => accept(event.url));
    return () => subscription.remove();
  }, [actionUrl]);
  const submit = () => {
    const issue = mode === 'verify' && linkToken ? null : mode === 'delete' ? null : validateFields(mode, email, password, confirm);
    if (issue) { setError(issue); return; }
    if ((mode === 'change' || mode === 'delete') && (!current || hasPassword !== true)) { setError('Enter your current password.'); return; }
    void run(async () => {
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === 'login') await authManager!.login({ email: normalizedEmail, password });
      if (mode === 'register') await authManager!.completeOAuth(() => authApi!.register({ email: normalizedEmail, password }));
      if (mode === 'forgot') { await authApi!.forgotPassword(normalizedEmail); setNotice('If eligible, you will receive a reset email. Check spam or try again later.'); }
      if (mode === 'verify') {
        if (linkToken) { await authApi!.verifyEmail(linkToken); changeMode('login'); onActionHandled?.(); setNotice('Email verified. You can now sign in.'); }
        else { await authApi!.resendVerification(normalizedEmail); setNotice('Request received. If eligible, a new verification email will be sent.'); }
      }
      if (mode === 'reset') {
        if (!linkToken) { setError('Open the reset link from your email first.'); return; }
        await authApi!.resetPassword(linkToken, password); await authManager!.logout(); changeMode('login'); onActionHandled?.(); setNotice('Password updated. Please sign in again.');
      }
      if (mode === 'change' || mode === 'delete') {
        const proof = { currentPassword: current };
        await authManager!.authorized(token => mode === 'change' ? authApi!.changePassword({ ...proof, newPassword: password }, token) : authApi!.deleteAccount(proof, token));
        await authManager!.logout(); changeMode('login'); setNotice(mode === 'change' ? 'Password updated. Please sign in again.' : 'Your current account data has been deleted.');
      }
      setPassword(''); setConfirm(''); setCurrent(''); setReauthToken('');
    });
  };
  const google = () => void run(async () => {
    if (authManager!.getSnapshot().status !== 'signed-out') throw new Error('LOGOUT_REQUIRED');
    await signInWithGoogle(authManager!, authApi!, 'login');
  });
  const locked = busy || sessionStatus === 'restoring';
  const emailField = ['login', 'register', 'forgot'].includes(mode) || (mode === 'verify' && !linkToken);
  return <SafeAreaView style={[styles.safe, theme.dark && { backgroundColor: theme.colors.background }]}><KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <View style={[styles.hero, { height: Math.max(155, Math.min(height * .30, 310)) }]}>
      <View style={styles.brandRow}><View style={styles.brandMark}><Text style={styles.brandLetter}>L</Text></View><Text style={styles.brand}>Githot Lens<Text style={styles.dot}>.</Text></Text></View>
      <View style={styles.art}><LensIllustration fullBleed/></View>
    </View>
    <ScrollView style={[styles.sheet, theme.dark && { backgroundColor: theme.colors.surface }]} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form} showsVerticalScrollIndicator={false}>
      {!['login', 'register', 'account'].includes(mode) && <Pressable disabled={locked} accessibilityRole="button" accessibilityLabel="Go back" onPress={() => { changeMode(profile ? 'account' : 'login'); onActionHandled?.(); }} style={styles.back}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><AppIcon name="arrow-left" size={18} color="#C14B12"/><Text style={styles.link}>Back</Text></View></Pressable>}
      <Text accessibilityRole="header" style={styles.title}>{copy[mode][0]}</Text>
      {copy[mode][1] !== '' && <Text style={styles.subtitle}>{copy[mode][1]}</Text>}
      {sessionStatus === 'preview' && <Text style={styles.info}>Preview mode · Mobile API is not configured.</Text>}
      {sessionStatus === 'restoring' && <View style={styles.status}><ActivityIndicator/><Text>Restoring your session…</Text></View>}
      {['offline', 'storage-error'].includes(sessionStatus) && <View style={styles.feedback}><Text>{sessionStatus === 'offline' ? 'Unable to restore your session. Check your connection and try again.' : 'Secure storage is unavailable. Unlock your device and try again.'}</Text><Button secondary title="Retry session restore" busy={locked} onPress={() => void run(async () => { await authManager!.restore(); })}/><Button secondary title="Clear local session" busy={locked} onPress={() => void run(async () => { await authManager!.logout(); })}/></View>}
      {emailField && <Field label="Email" email value={email} onChange={setEmail} disabled={locked}/>}
      {['login', 'register', 'reset', 'change'].includes(mode) && <Field label={['reset', 'change'].includes(mode) ? 'New password' : 'Password'} password value={password} onChange={setPassword} disabled={locked}/>}
      {['register', 'reset', 'change'].includes(mode) && <Field label="Confirm password" password value={confirm} onChange={setConfirm} disabled={locked}/>}
      {['change', 'delete'].includes(mode) && <>
        {hasPassword !== false && <Field label="Current password" password value={current} onChange={value => { setCurrent(value); setReauthToken(''); }} disabled={locked}/>}
        {mode === 'delete' && <Text style={styles.hint}>This deletes your Lens account, not your Google account or system calendar events.</Text>}
      </>}
      {error !== '' && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text>}
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      {mode === 'account' ? <>
        <View style={styles.accountCard}><Text style={styles.label}>VERIFIED EMAIL</Text><Text selectable style={styles.accountEmail}>{profile?.email}</Text><Text style={styles.hint}>Roles: {profile?.roles.join(', ')} · Securely stored session.</Text></View>
        {hasPassword === true && <Button secondary title="Change password" busy={locked} onPress={() => changeMode('change')}/>}
        <Button title="Sign out" busy={locked} onPress={() => void run(async () => { await authManager!.logout(); })}/>
        <Button secondary title="Sign out on all devices" busy={locked} onPress={() => void run(async () => { await authManager!.authorized(token => authApi!.logoutAll(token)); await authManager!.logout(); })}/>
        <Pressable disabled={locked} accessibilityRole="button" onPress={() => changeMode('delete')} style={styles.back}><Text style={styles.error}>Delete account</Text></Pressable>
      </> : <>
        {mode === 'login' && <Pressable disabled={locked} accessibilityRole="button" onPress={() => changeMode('forgot')} style={styles.forgot}><Text style={styles.link}>Forgot password?</Text></Pressable>}
        <Button title={mode === 'verify' && linkToken ? 'Verify email' : copy[mode][2]} busy={locked} danger={mode === 'delete'} onPress={() => {
          if (mode === 'delete') Alert.alert('Delete your Lens account?', 'Your current account data will be lost. This cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete account', style: 'destructive', onPress: submit }]);
          else submit();
        }}/>
        {['login', 'register'].includes(mode) && <>
          <View style={styles.separator}><Text style={styles.hint}>Or continue with</Text></View>
          <GoogleButton disabled={locked} onPress={google}/>
          <View style={styles.switchRow}><Text style={styles.switchHint}>{mode === 'login' ? "Don't have an account?" : 'Already have an account?'}</Text>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} style={styles.switchAction} onPress={() => changeMode(mode === 'login' ? 'register' : 'login')}>
              <Text style={styles.switchText}>{mode === 'login' ? 'Sign up' : 'Log in'}</Text>
            </Pressable>
          </View>
        </>}
      </>}
    </ScrollView>
  </KeyboardAvoidingView></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#ffe1c7' }, page: { flex: 1, width: '100%', maxWidth: 540, alignSelf: 'center' }, hero: { backgroundColor: '#ffc391' },
  brandRow: { position: 'absolute', top: 20, left: 24, zIndex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff4e8', borderRadius: 14, padding: 8 }, brandMark: { width: 26, height: 26, borderRadius: 9, backgroundColor: '#e66d35', alignItems: 'center', justifyContent: 'center' }, brandLetter: { color: '#fff', fontSize: 17, fontWeight: '800' },
  brand: { fontSize: 18, fontWeight: '800', color: '#352c28', letterSpacing: -.5 }, dot: { color: '#bb4b1c' },
  art: { flex: 1 }, sheet: { flex: 1, marginTop: -24, backgroundColor: '#fff', borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' }, form: { paddingHorizontal: 24, paddingTop: 28, paddingBottom: 36, flexGrow: 1 },
  title: { fontSize: 25, fontWeight: '700', letterSpacing: -.6, color: '#292725', lineHeight: 33, marginBottom: 24 }, subtitle: { fontSize: 14, lineHeight: 21, color: '#7b6b5e', marginTop: -14, marginBottom: 20 },
  field: { marginBottom: 14 }, label: { fontSize: 12, fontWeight: '700', color: '#5e4f43', marginBottom: 8 }, inputRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#f4f3f1', backgroundColor: '#f4f3f1', borderRadius: 18 }, fieldIcon: { paddingLeft: 17, paddingRight: 10 }, input: { flex: 1, minWidth: 0, fontSize: 14, color: '#382a23', paddingRight: 12, paddingVertical: 16 }, eye: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  link: { color: '#a8461b', fontWeight: '600', fontSize: 13 }, forgot: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', marginTop: -4, marginBottom: 7 }, button: { minHeight: 56, borderRadius: 28, backgroundColor: '#c64d17', alignItems: 'center', justifyContent: 'center', marginTop: 8 }, secondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e8dfd5' }, danger: { backgroundColor: '#b52b2b' }, buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  separator: { alignItems: 'center', marginTop: 24, marginBottom: 12 }, hint: { color: '#7b6b5e', fontSize: 12, lineHeight: 18 }, switchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', marginTop: 20, gap: 4 }, switchHint: { fontSize: 13, color: '#77716b' }, switchAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }, switchText: { fontSize: 13, fontWeight: '700', color: '#382a23' },
  error: { color: '#a32828', fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 8 }, notice: { color: '#336347', fontSize: 13, lineHeight: 20, padding: 12, backgroundColor: '#eef5ed', borderRadius: 12, marginBottom: 8 }, info: { color: '#725c4b', backgroundColor: '#f5ede3', padding: 10, fontSize: 11, borderRadius: 10, marginBottom: 12 }, back: { minHeight: 44, justifyContent: 'center' }, status: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }, feedback: { padding: 12, backgroundColor: '#f6ede1', borderRadius: 12, marginBottom: 12 }, accountCard: { padding: 18, borderRadius: 15, backgroundColor: '#f4ede3', marginBottom: 12 }, accountEmail: { color: '#382a23', fontSize: 17, marginBottom: 9 },
});
