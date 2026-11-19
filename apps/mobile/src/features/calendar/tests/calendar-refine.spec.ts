import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { monthDays, shiftMonth, weekColumns, wheelIndex } from '../model/calendar-model';
const read = (path: string) => readFileSync(resolve(__dirname,'..',path),'utf8');
it('fits seven days at360dp, wraps at320dp/large font', () => { expect(weekColumns(336,1)).toBe(7); expect(weekColumns(296,1)).toBe(4); expect(weekColumns(336,1.5)).toBe(4); });
it('calendar aligns Monday and leap month, clamps month before2026', () => {
  expect(monthDays('2028-02-01').filter(Boolean)).toHaveLength(29); expect(monthDays('2026-10-01').slice(0,3)).toEqual([null,null,null]);
  expect(shiftMonth('2026-01-31',1)).toBe('2026-02-01'); expect(shiftMonth('2026-01-01',-1)).toBe('2026-01-01'); expect(shiftMonth('2100-12-01',1)).toBe('2100-12-01');
});
it.each([[0,0],[47,1],[1104,23],[-100,0],[99999,23]])('snaps hour offset %s to %s', (offset,index) => { expect(wheelIndex(offset,48,24)).toBe(index); });
it('supports every minute at enlarged row height', () => { expect(wheelIndex(59*72,72,60)).toBe(59); expect(wheelIndex(14.6*72,72,60)).toBe(15); });
describe('supplemental source boundaries, not rendered layout proof', () => {
  const picker = read('components/CalendarPickers.tsx'), screen = read('screens/CalendarScreen.tsx'), dialog = read('components/CalendarDialog.tsx');
  it('reveals selected year, starts2026 and highlights selection', () => { expect(picker).toContain('2026 + i'); expect(picker).toContain('onContentSizeChange={revealYear}'); expect(picker).toContain("year === selectedYear ? 'contained'"); expect(picker).not.toContain('1900'); });
  it('uses full row background without lines/visible steppers/instructions, retains adjustable actions', () => {
    expect(picker).toContain('backgroundColor: theme.colors.primaryContainer'); expect(picker).not.toMatch(/borderTopWidth|borderBottomWidth|\+1|−1|24-hour time/);
    expect(picker).toContain('accessibilityRole="adjustable"'); expect(picker).toContain("name: 'increment'"); expect(picker).toContain('snapToInterval={rowHeight}');
    expect(picker).toContain('scrollEventThrottle={16} onScroll='); expect(picker).not.toContain('[value, rowHeight]');
  });
  it('retains one dialog, title only keyboard input and keyboard dismissal before switching panes', () => {
    expect(screen.match(/<CalendarDialog /g)).toHaveLength(1); expect(screen.match(/<TextInput /g)).toHaveLength(1);
    expect(screen).toContain('Keyboard.dismiss(); setPane(target)');
    // Keyboard overlap is covered by interaction tests and native checks, rather than a source conditional.
  });
  it('groups date/time actions, accessible header close and right-aligned colored event actions', () => {
    expect(screen).toContain('onPress={() => choose(key)}'); expect(screen).toMatch(/mode="contained-tonal"[^>]*icon="pencil-outline"/);
    expect(screen).toContain("iconButton('close', t('Close', 'Đóng'), close)"); expect(screen).toContain('buttonColor={theme.colors.error} textColor={theme.colors.onError}'); expect(dialog).toContain("justifyContent: 'flex-end'");
  });
});
