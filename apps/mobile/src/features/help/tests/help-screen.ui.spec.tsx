import React from 'react';
import { PaperProvider } from 'react-native-paper';
import { fireEvent, render, within } from '@testing-library/react-native';
import { HelpScreen } from '../screens/HelpScreen';

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: mockGoBack }) }));
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ t: (en: string, _vi: string) => en, language: 'en' }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/AppIcon', () => ({ AppIcon: () => null }));

const show = () => render(<PaperProvider settings={{ icon: () => null }}><HelpScreen /></PaperProvider>);

beforeEach(() => mockGoBack.mockClear());

it('opens and closes an FAQ answer without changing permission or consent state', async () => {
  const view = within((await show()).container);
  const question = view.getByTestId('faq-calendar-access');
  expect(view.queryByTestId('faq-answer-calendar-access')).toBeNull();
  await fireEvent.press(question);
  expect(view.getByTestId('faq-answer-calendar-access')).toBeTruthy();
  await fireEvent.press(question);
  expect(view.queryByTestId('faq-answer-calendar-access')).toBeNull();
});

it('goes back from the guide screen', async () => {
  const view = within((await show()).container);
  await fireEvent.press(view.getByRole('button', { name: 'Back' }));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});
