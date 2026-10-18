/** Source colors remain decorative; text uses readable theme colors, not arbitrary event RGB. */
export function eventCardAppearance(color: string | undefined, surface: string, outline: string, dark: boolean) {
  if (!color || !/^#[a-f\d]{6}$/i.test(color)) return { backgroundColor: surface, borderLeftColor: outline };
  const resolved = color.toUpperCase();
  return { backgroundColor: resolved + (dark ? '24' : '14'), borderLeftColor: resolved };
}
