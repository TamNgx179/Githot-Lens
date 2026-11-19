/** Return the current offset unless the focused field is actually outside the viewport. */
export function focusedFieldOffset(offset: number, viewport: number, top: number, height: number, margin = 8) {
  if (viewport <= 0) return offset;
  const bottom = top + height;
  if (top < offset + margin) return Math.max(0, top - margin);
  if (bottom > offset + viewport - margin) return Math.max(0, Math.min(top - margin, bottom - viewport + margin));
  return offset;
}
