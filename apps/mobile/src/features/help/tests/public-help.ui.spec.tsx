import React from 'react';
import * as Native from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { PublicHelpDialog } from '../components/PublicHelpDialog';
let mockVi = false;
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string, vi: string) => mockVi ? vi : en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/ClayIllustration', () => ({ ClayIllustration: () => null }));
afterEach(() => { mockVi = false; jest.restoreAllMocks(); });
it('opens bundled policy without a session and Back returns to Help before closing',async()=>{
  const close=jest.fn();
  await render(<PaperProvider settings={{icon:()=>null}}><PublicHelpDialog visible onClose={close}/></PaperProvider>);
  await fireEvent.press(screen.getByRole('button',{name:'Privacy'}));
  expect(screen.getByText('Your account')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button',{name:'Back'}));
  expect(screen.getByRole('button',{name:'Documents & OCR'})).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button',{name:'Terms'}));
  expect(screen.getByText('Using Lens')).toBeTruthy();
  await fireEvent(screen.getByTestId('public-help'),'requestClose');
  expect(close).not.toHaveBeenCalled();
  await fireEvent(screen.getByTestId('public-help'),'requestClose');
  expect(close).toHaveBeenCalledTimes(1);
});

it.each([false, true])('keeps policy controls reachable on a small screen at 200%% font, Vietnamese=%s', async vi => {
  mockVi = vi;
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
  await render(<PaperProvider settings={{ icon: () => null }}><PublicHelpDialog visible onClose={jest.fn()} /></PaperProvider>);
  expect(screen.getByTestId('public-help-policies')).toHaveStyle({ flexDirection: 'column' });
  await fireEvent.press(screen.getByRole('button', { name: vi ? 'Riêng tư' : 'Privacy' }));
  expect(screen.getByText(vi ? 'Tài khoản của bạn' : 'Your account')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: vi ? 'Quay lại' : 'Back' }));
  await fireEvent.press(screen.getByRole('button', { name: vi ? 'Điều khoản' : 'Terms' }));
  expect(screen.getByText(vi ? 'Sử dụng Lens' : 'Using Lens')).toBeTruthy();
});
