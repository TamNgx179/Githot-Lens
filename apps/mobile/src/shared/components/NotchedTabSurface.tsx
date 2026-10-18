import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { tabNotchPath } from '../layout/tab-notch';

export function NotchedTabSurface({ color, centerOffset, outlineColor }: { color: string; centerOffset: number; outlineColor?: string }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={StyleSheet.absoluteFill} onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    }}>
    {size.width > 0 && <Svg width={size.width} height={size.height}>
      <Path d={tabNotchPath(size.width, size.height, centerOffset)} fill={color} stroke={outlineColor} strokeWidth={outlineColor ? 1 : 0} />
    </Svg>}
  </View>;
}
