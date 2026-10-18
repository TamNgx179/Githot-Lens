import { eventCardAppearance } from '../model/event-appearance';
import { lightPalette, darkPalette } from '../../../shared/preferences/palette';
it('keeps the selected source blue visible in stripe and subtle light/dark tint', () => {
  expect(eventCardAppearance('#039be5', 'surface', 'outline', false)).toEqual({ borderLeftColor: '#039BE5', backgroundColor: '#039BE514' });
  expect(eventCardAppearance('#039be5', 'surface', 'outline', true)).toEqual({ borderLeftColor: '#039BE5', backgroundColor: '#039BE524' });
});
it.each([undefined, '', 'blue', '#bad', '#00112233', 'rgba(0,0,0,1)'])('does not invent a color for missing/unsupported input %s', color => {
  expect(eventCardAppearance(color, 'surface', 'outline', false)).toEqual({ backgroundColor: 'surface', borderLeftColor: 'outline' });
});
function rgb(hex: string) { return hex.slice(1).match(/../g)!.slice(0, 3).map(value => parseInt(value, 16)); }
function luminance(channels: number[]) { const values = channels.map(channel => { const value = channel / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4; }); return values[0] * .2126 + values[1] * .7152 + values[2] * .0722; }
it.each([lightPalette, darkPalette])('keeps theme text readable on arbitrary tinted source colors', palette => {
  for (const color of ['#000000', '#FFFFFF', '#039BE5', '#D50000', '#00FF00', '#FFFF00', '#AA00FF']) {
    const dark = palette === darkPalette, style = eventCardAppearance(color, palette.surfaceVariant, palette.outlineVariant, dark);
    const alpha = parseInt(style.backgroundColor.slice(-2), 16) / 255;
    const background = rgb(color).map((channel, index) => channel * alpha + rgb(palette.surface)[index] * (1 - alpha));
    for (const foreground of [palette.onSurface, palette.onSurfaceVariant]) {
      const a = luminance(rgb(foreground)), b = luminance(background);
      expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(4.5);
    }
  }
});
