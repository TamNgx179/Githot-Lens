import Svg, { Circle, Path, Rect } from 'react-native-svg';
export function FieldIcon({ email }: { email: boolean }) {
  return <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="#8c8985" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    {email ? <><Rect x={3} y={5} width={18} height={14} rx={3}/><Path d="m4 7 8 6 8-6"/></> : <><Rect x={5} y={10} width={14} height={11} rx={3}/><Path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>}
  </Svg>;
}
/** Decorative icons: accessible action names belong to the enclosing button. */
export function EyeIcon({ hidden }: { hidden: boolean }) {
  return <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="#75665a" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/>
    <Circle cx={12} cy={12} r={3}/>
    {hidden && <Path d="m3 3 18 18" strokeWidth={2}/>}
  </Svg>;
}
