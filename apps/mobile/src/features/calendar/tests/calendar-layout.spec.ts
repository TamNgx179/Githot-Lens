import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const screen = readFileSync(resolve(__dirname, '../screens/CalendarScreen.tsx'), 'utf8');
// Supplemental source invariants: Jest does not measure actual Android pixels or font baselines.
it('derives palette width before first paint rather than using a zero-width onLayout pass', () => {
  const source = readFileSync(resolve(__dirname, '../components/EventOptions.tsx'), 'utf8');
  const picker = source.slice(source.indexOf('export function ColorPicker'));
  expect(picker).toContain('Math.min(480, width - 16) - 48');
  expect(picker).not.toContain('onLayout='); expect(picker).not.toContain('useState(0)');
});
it('places the account checkbox after the flexible email label in a 48dp row', () => {
  const source = readFileSync(resolve(__dirname, '../components/CreateDestinations.tsx'), 'utf8');
  const row = source.slice(source.indexOf('<Pressable accessibilityRole="checkbox"'), source.indexOf('{checked && writable.length'));
  expect(row).toContain("minHeight: 48, flexDirection: 'row'");
  expect(row.indexOf('{title}')).toBeLessThan(row.indexOf('<Checkbox'));
  expect(row).toContain('flex: 1');
});
it('keeps the create-task icon and label in one centered group with symmetric padding', () => {
  const cta = screen.slice(screen.indexOf("{connected && <Pressable"), screen.indexOf("{!connected && <Button"));
  expect(cta).toContain('paddingHorizontal: 16, paddingVertical: 12');
  expect(cta).toContain("justifyContent: 'center'"); expect(cta).toContain('includeFontPadding: false');
  expect(cta).toContain("textAlignVertical: 'center'"); expect(cta).not.toContain("flexWrap: 'wrap'");
});
it('uses equal-width source color cells instead of fixed-width wrapping dots and retains 48dp targets', () => {
  const source = readFileSync(resolve(__dirname, '../components/EventOptions.tsx'), 'utf8');
  const picker = source.slice(source.indexOf('export function ColorPicker'));
  expect(picker).toContain('colorColumns(gridWidth, fontScale)'); expect(picker).toContain('`${100 / columns}%`');
  expect(picker).toContain('width: 48, minHeight: 48'); expect(picker).not.toContain("t('Calendar default'");
});
