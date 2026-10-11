import { darkPalette, lightPalette } from '../../../shared/preferences/palette';

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
}
describe.each([['light', lightPalette], ['dark', darkPalette]] as const)('%s semantic colors', (_, palette) => {
  it('keeps normal text, placeholders, errors and primary button text readable', () => {
    for (const [text, background] of [[palette.onSurface, palette.surface], [palette.onSurface, palette.surfaceVariant], [palette.onSurfaceVariant, palette.surfaceVariant], [palette.error, palette.surface], [palette.onPrimary, palette.primary]]) {
      expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('keeps input borders and focus/error outlines distinct from input surfaces', () => {
    for (const stroke of [palette.outline, palette.primary, palette.error]) expect(contrast(stroke, palette.surfaceVariant)).toBeGreaterThanOrEqual(3);
  });
});
