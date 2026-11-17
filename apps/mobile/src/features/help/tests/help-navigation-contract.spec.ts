import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

it('exposes the guide from Profile and registers a stack route', () => {
  const profile = readFileSync(resolve(__dirname, '../../profile/screens/ProfileScreen.tsx'), 'utf8');
  const navigation = readFileSync(resolve(__dirname, '../../../app/navigation/MainNavigator.tsx'), 'utf8');
  const types = readFileSync(resolve(__dirname, '../../../app/navigation/navigation.types.ts'), 'utf8');
  expect(profile).toContain("navigation.navigate('Help')");
  expect(navigation).toContain('<Stack.Screen name="Help" component={HelpScreen}');
  expect(types).toContain('Help: undefined');
});
