import { colorColumns, defaultSourceBlue } from '../model/source-colors';
import { commonColors, newCreateBatch } from '../model/device-create-batch';
const light = { key: 'light', color: '#90caf9', name: 'Light blue' }, blue = { key: 'blue', color: '#039BE5', name: 'Blue' }, red = { key: 'red', color: '#D50000', name: 'Red' };
it('prefers exact light blue without mutating palette or fabricating keys', () => {
  const palette = Object.freeze([blue, light, red]); expect(defaultSourceBlue([...palette])).toBe(light);
  expect(palette.map(color => color.key)).toEqual(['blue', 'light', 'red']);
});
it('chooses only an actual supported blue shade when exact light blue is unavailable', () => {
  expect(defaultSourceBlue([red, blue])).toBe(blue);
  expect(defaultSourceBlue([{ key: 'green', color: '#00FF00', name: 'Green' }, { key: 'gray', color: '#CCCCCC', name: 'Gray' }, red])).toBeNull();
  expect(defaultSourceBlue([{ key: 'bad', color: '#xyz123', name: 'Bad' }])).toBeNull(); expect(defaultSourceBlue([])).toBeNull();
});
it('maps the chosen shared default blue into each account’s own provider key', () => {
  const palettes = [[light, red], [{ ...light, key: 'other-account-blue' }, red]];
  const choice = defaultSourceBlue(commonColors(palettes))!;
  const target = { id: '1', identity: 'a'.repeat(64), accountName: 'one@example.com', timezone: 'UTC', name: 'Calendar', writable: true, localOnly: false };
  let id = 0;
  const batch = newCreateBatch('owner', { title: 'test', date: '2026-10-17', start: '09:00', end: '10:00', colorKey: choice.key }, [target, { ...target, id: '2', accountName: 'two@example.com' }], palettes, () => String(++id));
  expect(batch.children.map(child => child.input.colorKey)).toEqual(['light', 'other-account-blue']);
  expect(defaultSourceBlue(commonColors([[light], [blue]]))).toBeNull();
});
it.each([260, 280, 320, 332, 344, 456])('uses equal columns across available width %s and keeps final-row positions aligned', width => {
  const columns = colorColumns(width), cell = width / columns;
  expect(cell).toBeGreaterThanOrEqual(52); expect(columns).toBeLessThanOrEqual(6);
  expect(cell * columns).toBeCloseTo(width);
  const positions = Array.from({ length: 11 }, (_, index) => (index % columns + .5) * cell);
  expect(positions[columns]).toBeCloseTo(positions[0]);
});
it('reduces columns for large font/accessibility and handles initial unmeasured width', () => {
  expect(colorColumns(320, 2)).toBe(3); expect(colorColumns(0)).toBe(1); expect(colorColumns(320)).toBe(6);
});
