import { lightPalette, darkPalette, navigationColors } from '../palette';
function luminance(hex: string) { const rgb = hex.slice(1).match(/../g)!.map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; }
function contrast(a: string, b: string) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
describe('Orange & Cream design tokens', () => {
  it('uses true white navigation in light mode and keeps dark navigation dark', () => {
    expect(navigationColors.light).toBe('#FFFFFF');
    expect(navigationColors.dark).toBe(darkPalette.surface);
    expect(contrast(lightPalette.onSurfaceVariant, navigationColors.light)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([lightPalette, darkPalette])('keeps primary, content and secondary text readable', palette => {
    expect(contrast(palette.primary, palette.onPrimary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.onSurface, palette.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.onSurfaceVariant, palette.background)).toBeGreaterThanOrEqual(4.5);
  });
});
