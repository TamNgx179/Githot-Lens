export function responsiveLayout(width: number, height: number, fontScale = 1) {
  const compact = width < 360 || height < 740;
  const gutter = width < 360 ? 12 : width < 600 ? 20 : 32;
  // Preserve the reference's prominent banner; scroll rather than shrinking it to a thumbnail.
  const heroHeight = Math.round(Math.max(155, Math.min(280, height * .3)));
  return {
    compact, gutter, contentMaxWidth: 600,
    settingsAvatarSize: compact ? 56 : 72,
    settingsGap: compact ? 10 : 14,
    heroHeight,
    // Bottom content clearance reserves two wrapped label lines plus the safe area.
    tabClearance: Math.ceil(100 + 32 * Math.max(fontScale, 1)),
    tabWidth: width,
    tabLabelVisible: true,
    introSize: Math.max(48, Math.min(240, width - gutter * 2, height * .38)),
  };
}
