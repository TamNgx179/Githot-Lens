import { useWindowDimensions } from 'react-native';
import { responsiveLayout } from './responsive';
export function useResponsiveLayout() {
  const { width, height, fontScale } = useWindowDimensions();
  const layout = responsiveLayout(width, height, fontScale);
  return { ...layout, compact: layout.compact || fontScale >= 1.5, largeText: fontScale >= 1.5, heroHeight: layout.heroHeight };
}
