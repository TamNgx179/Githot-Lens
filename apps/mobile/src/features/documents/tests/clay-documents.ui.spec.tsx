import { fireEvent, render, screen } from '@testing-library/react-native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { documentFixture } from './fixtures';

jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ t: (en: string) => en }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const theme = { light: MD3LightTheme, dark: MD3DarkTheme };

it.each(['light', 'dark'] as const)('keeps the Documents empty state and paste dialog usable in %s', async mode => {
  const fixture = documentFixture();
  const view = await render(<PaperProvider theme={theme[mode]} settings={{ icon: () => null }}>
    <DocumentsScreen service={fixture.service} />
  </PaperProvider>);
  try {
    expect(await screen.findByText('No files yet.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Documents' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Paste text' }));
    expect(screen.getByPlaceholderText('Paste text here')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByPlaceholderText('Paste text here')).toBeNull();
  } finally { await view.unmount(); fixture.close(); }
});

it('keeps populated content visible and drops the empty state', async () => {
  const fixture = documentFixture();
  await fixture.service.importText('Field notes', 'Synthetic notes');
  const view = await render(<PaperProvider settings={{ icon: () => null }}>
    <DocumentsScreen service={fixture.service} />
  </PaperProvider>);
  try {
    expect(await screen.findByText('Field notes')).toBeTruthy();
    expect(screen.queryByText('No files yet.')).toBeNull();
  } finally { await view.unmount(); fixture.close(); }
});
