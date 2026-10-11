import { tabNotchPath } from '../../../shared/layout/tab-notch';

describe('notch geometry (native appearance checked separately)', () => {
  it.each([320, 360, 412, 600, 800, 1024])('centers the curved cutout across a %idp surface', width => {
    const path = tabNotchPath(width, 88);
    expect(path).toContain(`${width / 2} 64 C`);
    expect(path).toContain(`H ${width} V 88 H 0 Z`);
    expect(path).not.toMatch(/NaN|Infinity/);
  });
  it('aligns to the usable center with asymmetric landscape safe areas', () => {
    expect(tabNotchPath(800, 88, 20)).toContain('420 64 C');
  });
});
