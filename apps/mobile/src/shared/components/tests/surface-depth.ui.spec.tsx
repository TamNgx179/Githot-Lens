import { Platform } from 'react-native';
import { surfaceDepth } from '../surface-depth';

it('keeps a native elevation fallback and omits inset shadow on Android 28', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(28);
  try {
    expect(surfaceDepth(false, 'dialog').elevation).toBeGreaterThan(0);
    expect(surfaceDepth(false, 'field').boxShadow).toBeUndefined();
  } finally { jest.restoreAllMocks(); }
});

it('uses a cast shadow and two inset shadows for the clay button and dialog on Android 29', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(29);
  try {
    for (const depth of ['primary', 'dialog'] as const) {
      const { boxShadow } = surfaceDepth(false, depth);
      expect(boxShadow).toMatch(/^0px/);
      expect(String(boxShadow).match(/inset/g)).toHaveLength(2);
    }
  } finally { jest.restoreAllMocks(); }
});
