/** Surface starts below the circular Create action and curves around it, not over it. */
export function tabNotchPath(width: number, height: number, centerOffset = 0) {
  const center = width / 2 + centerOffset;
  return `M 0 14 H ${center - 44} C ${center - 30} 14 ${center - 30} 64 ${center} 64 C ${center + 30} 64 ${center + 30} 14 ${center + 44} 14 H ${width} V ${height} H 0 Z`;
}
