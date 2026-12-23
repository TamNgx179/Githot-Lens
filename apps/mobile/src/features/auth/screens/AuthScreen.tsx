import { offerZaloLink } from '../../zalo/services/zalo-link-inbox';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text as NativeText, TextInput, View } from 'react-native';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { translateAuth } from '../../../shared/preferences/auth-copy';
import { Checkbox, useTheme } from 'react-native-paper';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountActions, authApi, authManager } from '../../../app/auth-runtime';
import { AccountCleanupError } from '../../profile/services/delete-account';
import { StaleSessionError } from '../services/session-manager';
import { useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { authMessage, authFieldErrors, readAuthAction, validateAuthFields, showAuthenticatedHome, type AuthField, type AuthFieldErrors } from '../services/auth-flow';
import { MainNavigator } from '../../../app/navigation/MainNavigator';
import { signInWithGoogle } from '../services/google-sign-in';
import { useAuth } from '../context/AuthProvider';
import { LensIllustration } from '../components/LensIllustration';
import { IntroAnimation } from '../components/IntroAnimation';
import { EyeIcon, FieldIcon } from '../components/AuthIcons';
import { AppIcon } from '../../../shared/components/AppIcon';
import { GoogleButton } from '../components/GoogleButton';
import type { UserProfile } from '../types/auth.types';
import { glossyPrimary, surfaceDepth } from '../../../shared/components/surface-depth';
import { useResponsiveLayout } from '../../../shared/layout/useResponsiveLayout';
import { focusedFieldOffset } from '../../../shared/layout/focused-field';
import { PublicHelpDialog } from '../../help/components/PublicHelpDialog';
type Mode = 'login' | 'register' | 'forgot' | 'verify' | 'reset' | 'account' | 'change' | 'delete';
function Text(props: ComponentProps<typeof NativeText>) {
  const { language } = usePreferences();
  const theme = useTheme(), textStyle = StyleSheet.flatten(props.style), color = textStyle?.color;
  const font = textStyle?.fontWeight === '700' ? theme.fonts.headlineSmall : textStyle?.fontWeight === '600' ? theme.fonts.labelLarge : theme.fonts.bodyMedium;
  const darkColor = theme.dark && typeof color === 'string' ? ({ '#292725': theme.colors.onSurface, '#382a23': theme.colors.onSurface, '#7b6b5e': theme.colors.onSurfaceVariant, '#77716b': theme.colors.onSurfaceVariant, '#5e4f43': theme.colors.onSurfaceVariant, '#a8461b': theme.colors.primary } as Record<string, string>)[color] : undefined;
  return <NativeText {...props} style={[props.style, { fontFamily: font.fontFamily, fontWeight: font.fontWeight }, darkColor ? { color: darkColor } : undefined]}>{typeof props.children === 'string' ? translateAuth(props.children, language) : props.children}</NativeText>;
}
const copy: Record<Mode, [string, string, string]> = {
  login: ['Welcome back', '', 'Log in'], register: ['Create your account', '', 'Create account'],
  forgot: ['Forgot your password?', 'Enter your email to request a reset link.', 'Send reset link'], verify: ['Check your inbox.', 'Open the verification link in your email to continue.', 'Resend email'],
  reset: ['A fresh start.', 'Choose a new password.', 'Reset password'], account: ['Your account.', 'Manage your identity and signed-in devices.', ''],
  change: ['Change your password.', 'You will need to sign in again on all devices.', 'Save password'], delete: ['Delete your account?', 'Delete your current account data. This cannot be undone.', 'Delete account'],
};
function Button({ title, onPress, busy = false, secondary = false, danger = false }: { title: string; onPress: () => void; busy?: boolean; secondary?: boolean; danger?: boolean }) {
  const { language } = usePreferences();
  const theme = useTheme(), layout = useResponsiveLayout();
  title = translateAuth(title, language);
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={onPress}
    style={({ pressed }) => [styles.button, layout.compact && { minHeight: 48, paddingVertical: 8, marginTop: 4 }, secondary && styles.secondary, danger && styles.danger, { backgroundColor: secondary ? theme.colors.surface : danger ? theme.colors.error : theme.dark || busy ? theme.colors.primary : glossyPrimary, borderColor: theme.colors.outlineVariant }, !busy && surfaceDepth(theme.dark, pressed || secondary ? 'card' : 'control'), pressed && { transform: [{ translateY: 2 }] }, busy && { opacity: .65 }]}>
    {busy ? <ActivityIndicator color={secondary ? theme.colors.onSurface : theme.colors.onPrimary}/> : <Text style={[styles.buttonText, { color: secondary ? theme.colors.onSurface : danger ? theme.colors.onError : theme.colors.onPrimary }]}>{title}</Text>}
  </Pressable>;
}
function Field({ label, placeholder, error, onBlur, onMeasured, value, onChange, password = false, email = false, disabled = false, onFocused }: { onFocused?: (frame: { y: number; height: number }) => void; onMeasured: (frame: { y: number; height: number }) => void; label: string; placeholder: string; error?: string; onBlur: () => void; value: string; onChange: (value: string) => void; password?: boolean; email?: boolean; disabled?: boolean }) {
  const { language } = usePreferences();
  label = translateAuth(label, language);
  const theme = useTheme(), layout = useResponsiveLayout();
  const frame = useRef({ y: 0, height: 48 });
  const [visible, setVisible] = useState(false), [focused, setFocused] = useState(false);
  return <View onLayout={event => { const { y, height } = event.nativeEvent.layout; frame.current = { y, height }; onMeasured(frame.current); if (focused) onFocused?.(frame.current); }} style={[styles.field, layout.compact && { marginBottom: 8 }]}>
    <Text style={{ color: theme.colors.onSurface, fontSize: 13, fontWeight: '600', marginBottom: 4 }}>{label}</Text>
    <View style={[styles.inputRow, !focused && !disabled && surfaceDepth(theme.dark, 'field'), layout.compact && { minHeight: 48 }, { backgroundColor: theme.colors.surfaceVariant, borderColor: error ? theme.colors.error : focused ? theme.colors.primary : theme.colors.outline, borderWidth: error || focused ? 2 : 1 }]}>
    <View style={styles.fieldIcon} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><FieldIcon email={email}/></View>
    <TextInput accessibilityLabel={label} accessibilityHint={error ? translateAuth(error, language) : undefined} editable={!disabled} value={value} onChangeText={onChange} secureTextEntry={password && !visible} autoCapitalize="none" autoCorrect={false}
      keyboardType={email ? 'email-address' : 'default'} textContentType={email ? 'emailAddress' : password ? 'password' : 'none'} maxLength={email ? 254 : 128}
      placeholder={translateAuth(placeholder, language)} placeholderTextColor={theme.colors.onSurfaceVariant} onFocus={() => { setFocused(true); onFocused?.(frame.current); }} onBlur={() => { setFocused(false); onBlur(); }} style={[styles.input, layout.compact && { paddingVertical: 10 }, { color: theme.colors.onSurface, fontFamily: theme.fonts.bodyMedium.fontFamily }]}/>
    {password && <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={translateAuth(visible ? 'Hide password' : 'Show password', language)} accessibilityState={{ disabled, expanded: visible }} onPress={() => setVisible(!visible)} style={styles.eye}><EyeIcon hidden={!visible}/></Pressable>}
  </View>{error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.colors.error, fontSize: 12, lineHeight: 18, marginTop: 4 }}>{error}</Text>}</View>;
}
export function AuthRoot() {
  const { timezoneReady: preferencesReady, introSeen, markIntroSeen } = usePreferences();
  // A plain cover hides Auth until storage says whether this is the first launch, so nothing flashes.
  const [phase, setPhase] = useState<'loading' | 'intro' | 'done'>('loading'), finish = useCallback(() => setPhase('done'), []);
  const intro = phase !== 'done';
  useEffect(() => {
    if (phase !== 'loading') return;
    if (preferencesReady) {
      setPhase(introSeen ? 'done' : 'intro');
      // Saved at the start: closing the app mid-animation must not replay it.
      if (!introSeen) markIntroSeen();
      return;
    }
    const timeout = setTimeout(finish, 3500);
    return () => clearTimeout(timeout);
  }, [phase, preferencesReady, introSeen, markIntroSeen, finish]);
  // Root màn hình Auth luôn mount để link cold/warm start không bị bỏ lỡ trong splash.
  return <View style={{ flex: 1 }}><View style={{ flex: 1 }} pointerEvents={intro ? 'none' : 'auto'} accessibilityElementsHidden={intro} importantForAccessibility={intro ? 'no-hide-descendants' : 'auto'}><AuthScreen/></View>{intro && <View testID="startup-cover" style={[StyleSheet.absoluteFill, { backgroundColor: '#fff9f2' }]}>{phase === 'intro' && <IntroAnimation onDone={finish}/>}</View>}</View>;
}
export function AuthScreen() {
  return authManager ? <SessionScreen/> : <AuthView profile={null} sessionStatus="preview"/>;
}
function SessionScreen() {
  const { user, status } = useAuth();
  const theme = useTheme(), { t } = usePreferences();
  const [actionUrl, setActionUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const accept = (url: string) => { if (!active) return; offerZaloLink(url); if (readAuthAction(url)) setActionUrl(url); };
    void Linking.getInitialURL().then(url => { if (url) accept(url); });
    const subscription = Linking.addEventListener('url', event => accept(event.url));
    return () => { active = false; subscription.remove(); };
  }, []);
  if (status === 'restoring' && !actionUrl) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center',
    gap: 12, backgroundColor: theme.colors.background }}>
    <ActivityIndicator size="large" color={theme.colors.primary} accessibilityLabel={t('Restoring session', 'Đang khôi phục phiên')} />
    <Text style={{ color: theme.colors.onSurface, fontWeight: '700' }}>Githot Lens</Text>
  </View>;
  return showAuthenticatedHome(status, user, Boolean(actionUrl)) ? <MainNavigator/> : <AuthView profile={user} sessionStatus={status} actionUrl={actionUrl} onActionHandled={() => setActionUrl(null)}/>;
}
function AuthView({ profile, sessionStatus, actionUrl, onActionHandled }: { profile: UserProfile | null; sessionStatus: string; actionUrl?: string | null; onActionHandled?: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const feedback = useFeedback(), { t } = usePreferences();
  const layout = useResponsiveLayout();
  const [keyboardOpen, setKeyboardOpen] = useState(Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const scroll = useRef<ScrollView>(null), formTop = useRef(0);
  const viewportHeight = useRef(0), fieldFrames = useRef<Partial<Record<AuthField, { y: number; height: number }>>>({});
  const scrollOffset = useRef(0);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const focusedField = useRef<{ y: number; height: number } | null>(null);
  const revealField = (frame = focusedField.current) => {
    focusedField.current = frame;
    clearTimeout(revealTimer.current);
    // Wait for Android's native focus/IME resize scroll before applying the field position.
    if (keyboardOpen && frame) revealTimer.current = setTimeout(() => {
      const target = focusedFieldOffset(scrollOffset.current, viewportHeight.current, formTop.current + frame.y, frame.height);
      if (Math.abs(target - scrollOffset.current) > 1) {
        scrollOffset.current = target;
        scroll.current?.scrollTo({ y: target, animated: false });
      }
    }, 180);
  };
  useEffect(() => {
    if (keyboardOpen) revealField();
    else { clearTimeout(revealTimer.current); scroll.current?.scrollTo({ y: 0, animated: false }); }
  }, [keyboardOpen]);
  useEffect(() => () => clearTimeout(revealTimer.current), []);
  const [mode, setMode] = useState<Mode>('login'), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState(''), [current, setCurrent] = useState('');
  const [remember, setRemember] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [linkToken, setLinkToken] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const editedFields = useRef<Partial<Record<AuthField, boolean>>>({});
  const [hasPassword, setHasPassword] = useState<boolean | null>(null), [reauthToken, setReauthToken] = useState('');
  const lock = useRef(false), mounted = useRef(true), identity = useRef(profile?.id);
  identity.current = profile?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const changeMode = (next: Mode) => { editedFields.current = {}; setMode(next); setPassword(''); setConfirm(''); setCurrent(''); setReauthToken(''); setError(''); setFieldErrors({}); setNotice(''); focusedField.current = null; fieldFrames.current = {}; clearTimeout(revealTimer.current); scroll.current?.scrollTo({ y: 0, animated: false }); if (next !== 'reset' && next !== 'verify') setLinkToken(''); };
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    const owner = identity.current;
    try { if (!authApi || !authManager) throw new Error('API_NOT_CONFIGURED'); await action(); }
    catch (cause) {
      if (cause instanceof StaleSessionError) return;
      if (cause instanceof AccountCleanupError) {
        if (cause.canReport()) feedback.show(t('Account deletion confirmed. Local cleanup is incomplete. Reopen the app; do not delete again.', 'Máy chủ đã xác nhận xóa tài khoản. Chưa dọn xong dữ liệu hoặc phiên trên máy. Hãy mở lại app, không cần xóa lại.'), 'info');
        return;
      }
      if (mounted.current && identity.current === owner) {
        const errors = authFieldErrors(cause);
        if (Object.keys(errors).length) setFieldErrors(errors); else setError(authMessage(cause));
      }
    }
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
      setPassword(''); setConfirm(''); setReauthToken(''); setError(''); setFieldErrors({}); setNotice(''); setLinkToken(action.token);
      setMode(action.purpose === 'verify-email' ? 'verify' : 'reset');
    };
    if (actionUrl) accept(actionUrl);
    else void Linking.getInitialURL().then(url => { if (url && mounted.current) accept(url); });
    const subscription = Linking.addEventListener('url', event => accept(event.url));
    return () => subscription.remove();
  }, [actionUrl]);
  const submit = () => {
    const issues = mode === 'verify' && linkToken ? {} : validateAuthFields(mode, email, password, confirm);
    if (mode === 'change' && (!current || hasPassword !== true)) issues.current = 'Enter your current password.';
    setFieldErrors(issues); setError('');
    if (Object.keys(issues).length) return;
    void run(async () => {
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === 'login') await authManager!.login({ email: normalizedEmail, password }, remember);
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
      if (mode === 'delete') {
        if (!accountActions) throw new Error('API_NOT_CONFIGURED');
        await accountActions.deleteAccount({ hasPassword: hasPassword === true, currentPassword: current },
          cleanup => feedback.show(cleanup?.state === 'pending'
            ? t('Account deleted. Related data cleanup is pending.', 'Đã xóa tài khoản. Đang dọn dữ liệu liên quan.')
            : t('Account deleted.', 'Đã xóa tài khoản.')));
      }
      if (mode === 'change') {
        const proof = { currentPassword: current };
        await authManager!.authorized(token => authApi!.changePassword({ ...proof, newPassword: password }, token));
        await authManager!.logout(); changeMode('login'); setNotice('Password updated. Please sign in again.');
      }
      setPassword(''); setConfirm(''); setCurrent(''); setReauthToken('');
    });
  };
  const google = () => void run(async () => {
    if (authManager!.getSnapshot().status !== 'signed-out') throw new Error('LOGOUT_REQUIRED');
    await signInWithGoogle(authManager!, authApi!, 'login', remember);
  });
  const locked = busy || sessionStatus === 'restoring';
  const fieldProps = (field: AuthField) => ({
    onMeasured: (frame: { y: number; height: number }) => { fieldFrames.current[field] = frame; },
    error: fieldErrors[field],
    onBlur: () => {
      // Native focus changes (including Google sign-in) are not form input.
      if (!editedFields.current[field] && !fieldErrors[field]) return;
      const issues = validateAuthFields(mode, email, password, confirm);
      if (field === 'current' && !current) issues.current = 'Enter your current password.';
      setFieldErrors(previous => ({ ...previous, [field]: issues[field] }));
    },
    onChange: (value: string) => {
      editedFields.current[field] = true;
      ({ email: setEmail, password: setPassword, confirm: setConfirm, current: setCurrent })[field](value);
      const issues = validateAuthFields(mode, field === 'email' ? value : email, field === 'password' ? value : password, field === 'confirm' ? value : confirm);
      if (field === 'current' && !value) issues.current = 'Enter your current password.';
      setFieldErrors(previous => ({ ...previous, [field]: previous[field] ? issues[field] : undefined, ...(field === 'password' && previous.confirm ? { confirm: issues.confirm } : {}) }));
    },
  });
  const emailField = ['login', 'register', 'forgot'].includes(mode) || (mode === 'verify' && !linkToken);
  const primaryAction = <Button title={mode === 'verify' && linkToken ? 'Verify email' : copy[mode][2]} busy={locked} danger={mode === 'delete'} onPress={() => {
          if (mode === 'delete') Alert.alert('Delete your Lens account?', 'Your current account data will be lost. This cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete account', style: 'destructive', onPress: submit }]);
          else submit();
        }}/>;
  const authActions = <>
        <View>{primaryAction}</View>
        {!keyboardOpen && ['login', 'register'].includes(mode) && <>
          <View style={[styles.separator, layout.compact && { marginTop: 8, marginBottom: 0 }]}><Text style={styles.hint}>Or continue with</Text></View>
          <GoogleButton disabled={locked} onPress={google}/>
          <View style={[styles.switchRow, layout.compact && { marginTop: 0 }]}><Text style={styles.switchHint}>{mode === 'login' ? "Don't have an account?" : 'Already have an account?'}</Text>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} style={styles.switchAction} onPress={() => changeMode(mode === 'login' ? 'register' : 'login')}>
              <Text style={styles.switchText}>{mode === 'login' ? 'Sign up' : 'Log in'}</Text>
            </Pressable>
          </View>
        </>}
  </>;
  return <><SafeAreaView style={[styles.safe, theme.dark && { backgroundColor: theme.colors.background }]}><KeyboardAvoidingView style={styles.page} behavior="padding" keyboardVerticalOffset={Platform.OS === 'android' ? insets.top : 0}>
    <ScrollView ref={scroll} onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}
      onLayout={event => { viewportHeight.current = event.nativeEvent.layout.height; revealField(); }} keyboardShouldPersistTaps="handled" keyboardDismissMode="none" style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator>
    {layout.heroHeight > 0 && <View style={[styles.hero, { height: layout.heroHeight }]}>
      <View style={styles.art}><LensIllustration fullBleed/></View>
    </View>}
    <View onLayout={event => { formTop.current = event.nativeEvent.layout.y; revealField(); }} style={[styles.sheet, styles.form, surfaceDepth(theme.dark, 'dialog'), { paddingHorizontal: layout.gutter, paddingTop: layout.compact ? 12 : 28, paddingBottom: layout.compact ? 12 : 36, marginTop: -24 }, theme.dark && { backgroundColor: theme.colors.surface }]}>
      {!['login', 'register', 'account'].includes(mode) && <Pressable disabled={locked} accessibilityRole="button" accessibilityLabel="Go back" onPress={() => { changeMode(profile ? 'account' : 'login'); onActionHandled?.(); }} style={styles.back}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><AppIcon name="arrow-left" size={26} color="#C14B12"/><Text style={[styles.link, { fontSize: 17 }]}>Back</Text></View></Pressable>}
      <Text accessibilityRole="header" style={[styles.title, layout.compact && { fontSize: 22, lineHeight: 29, marginBottom: 10 }]}>{copy[mode][0]}</Text>
      {copy[mode][1] !== '' && <Text style={styles.subtitle}>{copy[mode][1]}</Text>}
      {sessionStatus === 'preview' && <Text style={styles.info}>Preview mode · Mobile API is not configured.</Text>}
      {sessionStatus === 'restoring' && <View style={styles.status}><ActivityIndicator/><Text>Restoring your session…</Text></View>}
      {['offline', 'storage-error'].includes(sessionStatus) && <View style={styles.feedback}><Text>{sessionStatus === 'offline' ? 'Unable to restore your session. Check your connection and try again.' : 'Secure storage is unavailable. Unlock your device and try again.'}</Text><Button secondary title="Retry session restore" busy={locked} onPress={() => void run(async () => { await authManager!.restore(); })}/><Button secondary title="Clear local session" busy={locked} onPress={() => void run(async () => { await authManager!.logout(); })}/></View>}
      {emailField && <Field key={`${mode}-email`} {...fieldProps('email')} onFocused={revealField} label="Email" placeholder="you@example.com" email value={email} disabled={locked}/>}
      {['login', 'register', 'reset', 'change'].includes(mode) && <Field key={`${mode}-password`} {...fieldProps('password')} onFocused={revealField} label={['reset', 'change'].includes(mode) ? 'New password' : 'Password'} placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'} password value={password} disabled={locked}/>}
      {['register', 'reset', 'change'].includes(mode) && <Field key={`${mode}-confirm`} {...fieldProps('confirm')} onFocused={revealField} label="Confirm password" placeholder="Re-enter your password" password value={confirm} disabled={locked}/>}
      {['change', 'delete'].includes(mode) && <>
        {mode === 'change' && hasPassword !== false && <Field key={`${mode}-current`} {...fieldProps('current')} onFocused={revealField} label="Current password" placeholder="Enter your current password" password value={current} disabled={locked}/>}
        {mode === 'delete' && <Text style={styles.hint}>This deletes your Lens account, not your Google account or system calendar events.</Text>}
      </>}
      {error !== '' && <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.error, { color: theme.colors.error }]}>{error}</Text>}
      {notice !== '' && <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>}
      {mode === 'account' ? <>
        <View style={styles.accountCard}><Text style={styles.label}>VERIFIED EMAIL</Text><Text selectable style={styles.accountEmail}>{profile?.email}</Text><Text style={styles.hint}>Roles: {profile?.roles.join(', ')} · Securely stored session.</Text></View>
        {hasPassword === true && <Button secondary title="Change password" busy={locked} onPress={() => changeMode('change')}/>}
        <Button title="Sign out" busy={locked} onPress={() => void run(async () => { await authManager!.logout(); })}/>
        <Button secondary title="Sign out on all devices" busy={locked} onPress={() => void run(async () => { await authManager!.authorized(token => authApi!.logoutAll(token)); await authManager!.logout(); })}/>
        <Pressable disabled={locked} accessibilityRole="button" onPress={() => changeMode('delete')} style={styles.back}><Text style={styles.error}>Delete account</Text></Pressable>
      </> : <>
        {mode === 'login' && <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', columnGap: 8 }}>
          <Checkbox.Item label={t('Remember me', 'Ghi nhớ đăng nhập')} status={remember ? 'checked' : 'unchecked'}
            position="leading" style={{ flexShrink: 1, minHeight: 48, paddingHorizontal: 0, paddingVertical: 0 }}
            labelStyle={{ fontSize: 13, marginLeft: 2, flexShrink: 1 }} disabled={locked} onPress={() => setRemember(value => !value)} />
          <Pressable disabled={locked} accessibilityRole="button" onPress={() => changeMode('forgot')} style={styles.forgot}>
            <Text style={[styles.link, { textAlign: 'right' }]}>Forgot password?</Text>
          </Pressable>
        </View>}
        {authActions}
      </>}
      <Pressable accessibilityRole="button" accessibilityLabel={t('Help, privacy & terms', 'Hướng dẫn, riêng tư & điều khoản')}
        onPress={() => { Keyboard.dismiss(); setHelpOpen(true); }} style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center', marginTop: 12 }}>
        <Text style={[styles.link, { color: theme.colors.primary, textAlign: 'center' }]}>{t('Help, privacy & terms', 'Hướng dẫn, riêng tư & điều khoản')}</Text>
      </Pressable>
    </View></ScrollView>
  </KeyboardAvoidingView></SafeAreaView><PublicHelpDialog visible={helpOpen} onClose={() => setHelpOpen(false)} /></>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#ffe1c7' }, page: { flex: 1, width: '100%', maxWidth: 540, alignSelf: 'center' }, hero: { backgroundColor: '#ffc391' },
  art: { flex: 1 }, sheet: { flexGrow: 1, flexShrink: 0, backgroundColor: '#fff', borderTopLeftRadius: 30, borderTopRightRadius: 30 }, form: { paddingHorizontal: 24, paddingTop: 28, paddingBottom: 36, flexGrow: 1 },
  title: { fontSize: 23, fontWeight: '700', letterSpacing: -.6, color: '#292725', lineHeight: 30, marginBottom: 18 }, subtitle: { fontSize: 14, lineHeight: 21, color: '#7b6b5e', marginTop: -14, marginBottom: 20 },
  field: { marginBottom: 10 }, label: { fontSize: 12, fontWeight: '700', color: '#5e4f43', marginBottom: 8 }, inputRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#f4f3f1', backgroundColor: '#f4f3f1', borderRadius: 18 }, fieldIcon: { paddingLeft: 17, paddingRight: 10 }, input: { flex: 1, minWidth: 0, fontSize: 14, color: '#382a23', paddingRight: 12, paddingVertical: 10 }, eye: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  link: { color: '#a8461b', fontWeight: '600', fontSize: 13 }, forgot: { flexShrink: 1, minHeight: 48, justifyContent: 'center', alignItems: 'flex-end' }, button: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 48, borderRadius: 22, backgroundColor: '#c64d17', alignItems: 'center', justifyContent: 'center', marginTop: 8 }, secondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#e8dfd5' }, danger: { backgroundColor: '#b52b2b' }, buttonText: { textAlign: 'center', flexShrink: 1, color: '#fff', fontSize: 15, fontWeight: '700' },
  separator: { alignItems: 'center', marginTop: 24, marginBottom: 12 }, hint: { color: '#7b6b5e', fontSize: 12, lineHeight: 18 }, switchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', marginTop: 20, gap: 4 }, switchHint: { fontSize: 13, color: '#77716b' }, switchAction: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 }, switchText: { fontSize: 13, fontWeight: '700', color: '#382a23' },
  error: { color: '#a32828', fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 8 }, notice: { color: '#336347', fontSize: 13, lineHeight: 20, padding: 12, backgroundColor: '#eef5ed', borderRadius: 12, marginBottom: 8 }, info: { color: '#725c4b', backgroundColor: '#f5ede3', padding: 10, fontSize: 11, borderRadius: 10, marginBottom: 12 }, back: { minHeight: 48, justifyContent: 'center' }, status: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }, feedback: { padding: 12, backgroundColor: '#f6ede1', borderRadius: 12, marginBottom: 12 }, accountCard: { padding: 18, borderRadius: 15, backgroundColor: '#f4ede3', marginBottom: 12 }, accountEmail: { color: '#382a23', fontSize: 17, marginBottom: 9 },
});
