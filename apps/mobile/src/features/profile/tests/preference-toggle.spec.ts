import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
describe('preference switch contract (native animation checked separately)', () => {
  const toggle = readFileSync(resolve(__dirname, '../../../shared/components/PreferenceToggle.tsx'), 'utf8');
  it('announces the value and supports tapping/sliding without extra decorative focus targets', () => {
    expect(toggle).toContain('accessibilityRole="switch"');
    expect(toggle).toContain('accessibilityState={{ checked, disabled }}');
    expect(toggle).toContain('accessibilityValue={{ text: values[checked ? 1 : 0] }}');
    expect(toggle).toContain('onPress={() => onChange(!checked)}');
    expect(toggle).toContain('onPanResponderRelease');
    expect(toggle).toContain('importantForAccessibility="no-hide-descendants"');
    expect(toggle).toContain('minHeight: 48');
    expect(toggle).toContain('width: 68, height: 32');
    expect(toggle).toContain('disabled={disabled}');
    expect(toggle).toContain('!disabled && Math.abs(gesture.dx)');
  });
  it('respects reduced motion and uses vector artwork instead of remote images', () => {
    expect(toggle).toContain('isReduceMotionEnabled');
    expect(toggle).toContain('reduceMotionChanged');
    expect(toggle).toContain('duration: reduced ? 0 : 240');
    expect(toggle).toContain('animation.stop()');
    expect(toggle).toContain('<Flag vietnam={checked}');
    expect(toggle).not.toContain('https://');
  });
});
