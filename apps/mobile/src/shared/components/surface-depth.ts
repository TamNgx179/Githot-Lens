import { Platform, type ViewStyle } from 'react-native';

export const glossyPrimary = '#A5480D';

type Depth = 'field' | 'card' | 'control' | 'primary' | 'dialog' | 'navigation';

const elevations: Record<Depth, readonly [number, number, number]> = {
  field: [0, 0, 0],
  card: [3, 8, 0.13],
  control: [4, 9, 0.17],
  primary: [5, 11, 0.24],
  dialog: [12, 26, 0.26],
  navigation: [4, 12, 0.14],
};

export function surfaceDepth(dark: boolean, depth: Depth): ViewStyle {
  const [offset, blur, opacity] = elevations[depth];
  const shade = dark ? '0,0,0' : '79,45,30';
  if (Platform.OS === 'android' && Number(Platform.Version) < 29) {
    // Leave the caller's outline visible on Android versions without inset shadows.
    return offset ? { elevation: offset, shadowColor: dark ? '#000000' : '#4F2D1E' } : {};
  }
  const inset = depth === 'field'
    ? `inset 1px 3px 6px rgba(${shade},.17), inset -1px -2px 5px rgba(255,255,255,${dark ? .07 : .7})`
    : depth === 'primary'
      ? 'inset 2px 3px 9px rgba(229,159,91,.16), inset -3px -4px 9px rgba(75,37,11,.30)'
      : `inset 2px 3px 8px rgba(255,248,241,${dark ? .09 : .36}), inset -3px -4px ${depth === 'dialog' ? 15 : 9}px rgba(${shade},${dark ? .38 : .18})`;
  return {
    boxShadow: offset ? `0px ${offset}px ${blur}px rgba(${shade},${opacity}), ${inset}` : inset,
  };
}
