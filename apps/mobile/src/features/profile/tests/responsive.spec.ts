import { responsiveLayout } from '../../../shared/layout/responsive';
describe('adaptive layout policy (not native layout proof)', () => {
  it.each([320, 360, 412, 600, 800, 1024])('bounds content at width %i', width => {
    const p = responsiveLayout(width, 640);
    expect(p.tabWidth).toBe(width);
    expect(p.introSize).toBeLessThanOrEqual(width - p.gutter * 2);
    expect(p.contentMaxWidth).toBe(600);
  });
  it.each([320, 480, 519])('retains the full banner in short viewport %i', height => {
    expect(responsiveLayout(360, height).heroHeight).toBeGreaterThanOrEqual(155);
    expect(responsiveLayout(360, height).heroHeight).toBeLessThanOrEqual(156);
  });
  it.each([1.5, 2])('bounds the banner and keeps tab labels at font scale %f', scale => {
    const p = responsiveLayout(360, 800, scale);
    expect(p.heroHeight).toBe(240); expect(p.tabLabelVisible).toBe(true);
    expect(p.tabClearance).toBeGreaterThan(responsiveLayout(360, 800, 1).tabClearance);
  });
  it('small phone uses compact spacing but still leaves space for a 48dp target', () => {
    const p = responsiveLayout(320, 568);
    expect(p.compact).toBe(true); expect(p.heroHeight).toBe(170);
    expect((p.tabWidth - 16) / 5).toBeGreaterThanOrEqual(48);
    expect(p.settingsAvatarSize).toBe(56);
    expect(p.settingsGap).toBe(10);
    expect(p.tabLabelVisible).toBe(true);
    expect(responsiveLayout(800, 1000).settingsAvatarSize).toBe(72);
  });
});
