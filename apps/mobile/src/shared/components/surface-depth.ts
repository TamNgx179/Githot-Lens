import { Platform, type ViewStyle } from 'react-native';

export const glossyPrimary = '#A5480D';

type Depth = 'field' | 'card' | 'control' | 'primary' | 'dialog' | 'navigation';

const elevations: Record<Depth, readonly [number, number, number]> = {
  field: [0, 0, 0],
  card: [5, 13, 0.12],
  control: [4, 10, 0.16],
  primary: [5, 12, 0.22],
  dialog: [12, 30, 0.24],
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
    ? `inset 2px 3px 6px rgba(${shade},${dark ? .3 : .10}), inset -2px -2px 5px rgba(255,255,255,${dark ? .07 : .85})`
    : depth === 'primary'
      ? 'inset 2px 3px 6px rgba(255,212,169,.24), inset -2px -4px 6px rgba(75,37,11,.23)'
      : `inset 2px 3px 5px rgba(255,255,255,${dark ? .09 : .95}), inset -3px -4px ${depth === 'dialog' ? 15 : 9}px rgba(${shade},${dark ? .38 : .10})`;
  return {
    boxShadow: offset ? `0px ${offset}px ${blur}px rgba(${shade},${opacity}), ${inset}` : inset,
  };
}
