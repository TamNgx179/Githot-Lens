import { Platform, type ViewStyle } from 'react-native';

export const glossyPrimary = '#A43705';

type Depth = 'field' | 'card' | 'control' | 'dialog' | 'navigation';

const shadows: Record<Depth, readonly [number, number, number]> = {
  field: [1, 3, 0.08],
  card: [4, 10, 0.15],
  control: [5, 9, 0.24],
  dialog: [12, 28, 0.24],
  navigation: [7, 16, 0.20],
};

// The same upper-left light source runs across controls, panels and recessed fields.
function face(dark: boolean, depth: Depth): string {
  if (depth === 'control') {
    const light = dark ? '.24' : '.15';
    return `radial-gradient(ellipse 125% 170% at -20% -62%, rgba(255, 255, 255, ${light}) 71%, rgba(255, 255, 255, 0) 72%), linear-gradient(180deg, rgba(255, 255, 255, .03) 0%, rgba(255, 255, 255, 0) 24%, rgba(0, 0, 0, .08) 89%, rgba(0, 0, 0, .28) 90%, rgba(0, 0, 0, .38) 100%)`;
  }
  if (depth === 'field') {
    return dark
      ? 'linear-gradient(180deg, rgba(0, 0, 0, .24), rgba(0, 0, 0, 0) 34%, rgba(255, 255, 255, .08))'
      : 'linear-gradient(180deg, rgba(0, 0, 0, .08), transparent 28%, rgba(255, 255, 255, .45))';
  }
  if (Platform.OS === 'android' && depth === 'card') {
    // Repeated cards use native elevation and a single neutral face on Android.
    return dark ? 'linear-gradient(160deg, rgba(255, 255, 255, .13), transparent 45%, rgba(0, 0, 0, .17))'
      : 'linear-gradient(160deg, rgba(255, 255, 255, .85), transparent 54%, rgba(0, 0, 0, .065))';
  }
  const bright = depth === 'dialog' || depth === 'navigation' ? '.94' : '.79';
  return dark
    ? 'radial-gradient(ellipse 110% 200% at 0% -88%, rgba(255, 255, 255, .19), transparent 80%), linear-gradient(156deg, rgba(255, 255, 255, .07), transparent 40%, rgba(0, 0, 0, .25))'
    : `radial-gradient(ellipse 110% 200% at 0% -88%, rgba(255, 255, 255, ${bright}), transparent 80%), linear-gradient(156deg, rgba(255, 255, 255, .48), transparent 55%, rgba(0, 0, 0, .065))`;
}

export function surfaceDepth(dark: boolean, depth: Depth): ViewStyle {
  const gradient = face(dark, depth);
  const fill: ViewStyle = Platform.OS === 'web'
    ? { backgroundImage: gradient } as ViewStyle
    : { experimental_backgroundImage: gradient };
  const [offset, blur, opacity] = shadows[depth];
  const ink = depth === 'control' && !dark ? '73,35,16' : '0,0,0';
  const shadow = `0px ${offset}px ${blur}px rgba(${ink},${dark ? opacity + 0.12 : opacity})`;
  const rim = depth === 'field' ? 'inset 0px 1px 2px rgba(0, 0, 0, .16)' : 'inset 0px 1px 1px rgba(255, 255, 255, .38)';
  if (Platform.OS === 'android' && (depth === 'card' || Number(Platform.Version) < 29)) return { ...fill, elevation: offset };
  return { ...fill, boxShadow: `${shadow}, ${rim}` };
}
