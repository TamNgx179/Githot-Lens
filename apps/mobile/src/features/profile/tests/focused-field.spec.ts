import { focusedFieldOffset } from '../../../shared/layout/focused-field';

it('does not move an already visible field when native focus or repeated layout fires', () => {
  expect(focusedFieldOffset(120, 300, 160, 56)).toBe(120);
  expect(focusedFieldOffset(120, 300, 160, 56)).toBe(120);
});
it('moves only enough to reveal a field covered by a docked keyboard', () => {
  const next = focusedFieldOffset(0, 240, 300, 56);
  expect(next).toBe(124);
  expect(focusedFieldOffset(next, 240, 300, 56)).toBe(next);
});
it('allows switching back up without scrolling past the top or overscrolling a tall editor', () => {
  expect(focusedFieldOffset(300, 240, 100, 56)).toBe(92);
  expect(focusedFieldOffset(0, 240, 0, 400)).toBe(0);
  expect(focusedFieldOffset(100, 0, 300, 56)).toBe(100);
});
