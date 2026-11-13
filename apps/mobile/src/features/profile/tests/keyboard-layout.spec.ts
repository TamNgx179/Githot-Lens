import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
describe('keyboard/responsive source invariants (not native layout proof)', () => {
  it('keeps the floating tab bar in the safe area without a raised create button', () => {
    const nav = readFileSync(resolve(__dirname, '../../../app/navigation/MainNavigator.tsx'), 'utf8');
    const bar = nav.slice(nav.indexOf('function BottomTabs'), nav.indexOf('export function MainNavigator'));
    expect(bar).toContain("width: '100%'");
    expect(bar).toContain('paddingBottom: insets.bottom + 8');
    expect(bar).not.toContain("position: 'absolute'");
    expect(bar).not.toContain('marginTop: -32');
    expect(bar).not.toContain('{selected &&');
    expect(bar).toContain('borderRadius: 32');
    expect(bar).toContain('minHeight: 52');
    expect(bar).toContain('backgroundColor: colors.surface');
    expect(bar).toContain('borderColor: colors.outlineVariant');
    expect(bar).not.toContain("t('Create new', 'Tạo mới')");
  });
  it('uses persistent labels, example placeholders and semantic inline field errors', () => {
    const auth = readFileSync(resolve(__dirname, '../../auth/screens/AuthScreen.tsx'), 'utf8');
    expect(auth).not.toContain('placeholder={label}');
    expect(auth).toContain('placeholder="you@example.com"');
    expect(auth).toContain('error ? theme.colors.error');
    expect(auth).toContain('accessibilityHint={error');
    expect(auth).toContain("{...fieldProps('confirm')}");
  });
  it('scrolls Auth fields and submit together, hiding secondary actions while typing', () => {
    const auth = readFileSync(resolve(__dirname, '../../auth/screens/AuthScreen.tsx'), 'utf8');
    expect(auth).toContain('keyboardDidShow');
    expect(auth).toContain('keyboardDidHide');
    expect(auth).toContain("!keyboardOpen && ['login', 'register'].includes(mode)");
    expect(auth.indexOf('{authActions}')).toBeLessThan(auth.indexOf('</ScrollView>'));
    expect(auth.slice(auth.indexOf('</ScrollView>'))).not.toContain('{primaryAction}');
    expect(auth).toContain('Math.max(primaryBottom.current');
    expect(auth).toContain('keyboardDismissMode="none"');
    expect(auth).toContain('onFocused={revealField}');
    expect(auth).toContain('formTop.current + frame.y - 8');
  });
  it('auth scrolls the prominent banner and form instead of shrinking all controls', () => {
    const auth = readFileSync(resolve(__dirname, '../../auth/screens/AuthScreen.tsx'), 'utf8');
    const art = readFileSync(resolve(__dirname, '../../auth/components/LensIllustration.tsx'), 'utf8');
    expect(auth.indexOf('<ScrollView')).toBeLessThan(auth.indexOf('layout.heroHeight > 0'));
    expect(art).toContain('resizeMode="cover"');
    expect(auth).not.toContain('allowFontScaling={false}');
  });
  it('security form uses keyboard-safe modal with scroll and separate actions', () => {
    const form = readFileSync(resolve(__dirname, '../components/SecurityDialog.tsx'), 'utf8');
    const modal = readFileSync(resolve(__dirname, '../../../shared/components/KeyboardSafeDialog.tsx'), 'utf8');
    expect(form).toContain('<KeyboardSafeDialog');
    expect(modal).toContain('KeyboardAvoidingView');
    expect(modal).toContain('keyboardShouldPersistTaps="handled"');
    expect(modal).toContain('useSafeAreaInsets');
    expect(modal.indexOf('{actions}')).toBeGreaterThan(modal.indexOf('</ScrollView>'));
    expect(modal).toContain('onRequestClose');
  });
  it('tabs do not cap height or truncate a scaled label to one line', () => {
    const nav = readFileSync(resolve(__dirname, '../../../app/navigation/MainNavigator.tsx'), 'utf8');
    expect(nav).not.toContain('height: 76');
    expect(nav).not.toContain('numberOfLines={1}');
    expect(nav).toContain("flexBasis: twoRows ? '50%'");
    expect(nav).toContain("alignSelf: 'stretch'");
    expect(nav).not.toContain('allowFontScaling={false}');
    expect(nav).toContain('minWidth: 48');
  });
});
