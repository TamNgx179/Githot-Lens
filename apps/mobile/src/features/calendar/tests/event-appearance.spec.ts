import { eventCardAppearance } from '../model/event-appearance';
import { lightPalette, darkPalette } from '../../../shared/preferences/palette';
it.each([lightPalette, darkPalette])('keeps the source color on the stripe and uses the theme surface', palette => {
  expect(eventCardAppearance('#039be5', palette.surface, palette.outlineVariant))
    .toEqual({ borderLeftColor: '#039BE5', backgroundColor: palette.surface });
});
it.each([undefined, '', 'blue', '#bad', '#00112233', 'rgba(0,0,0,1)'])('does not invent a color for missing/unsupported input %s', color => {
  expect(eventCardAppearance(color, 'surface', 'outline')).toEqual({ backgroundColor: 'surface', borderLeftColor: 'outline' });
});
