import React from 'react';
import * as Native from 'react-native';
import { PaperProvider, MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import { render, screen, fireEvent, cleanup } from '@testing-library/react-native';
import { HelpScreen } from '../screens/HelpScreen';
import { helpTopics } from '../content';
let mockVi = false;
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string, vi: string) => mockVi ? vi : en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/ClayIllustration', () => ({ ClayIllustration: () => null }));
afterEach(() => { cleanup(); mockVi=false; jest.restoreAllMocks(); });
it.each([false, true])('opens and collapses topics in language vi=%s without requests', async vi => {
  mockVi=vi;
  const network=jest.spyOn(global,'fetch').mockRejectedValue(new Error('offline'));
  await render(<PaperProvider theme={vi?MD3DarkTheme:MD3LightTheme} settings={{icon:()=>null}}><HelpScreen/></PaperProvider>);
  const title=helpTopics[0].title[vi?1:0], firstStep=helpTopics[0].steps[0][vi?1:0];
  expect(screen.queryByLabelText(`1. ${firstStep}`)).toBeNull();
  await fireEvent.press(screen.getByRole('button',{name:title}));
  expect(screen.getByLabelText(`1. ${firstStep}`)).toBeTruthy();
  expect(screen.getByRole('button',{name:title,expanded:true})).toBeTruthy();
  await fireEvent.press(screen.getByRole('button',{name:helpTopics[1].title[vi?1:0]}));
  expect(screen.queryByLabelText(`1. ${firstStep}`)).toBeNull();
  expect(network).not.toHaveBeenCalled();network.mockRestore();
});
it('exposes all recovery and privacy instructions with no duplicate topic ids', async()=>{
  await render(<PaperProvider settings={{icon:()=>null}}><HelpScreen/></PaperProvider>);
  expect(new Set(helpTopics.map(t=>t.id)).size).toBe(helpTopics.length);
  for(const topic of helpTopics){
    await fireEvent.press(screen.getByRole('button',{name:topic.title[0]}));
    topic.steps.forEach((step, index) => expect(screen.getByLabelText(`${index + 1}. ${step[0]}`)).toBeTruthy());
  }
  await fireEvent.press(screen.getByRole('button',{name:'When something goes wrong'}));
  expect(screen.getByRole('button',{name:'When something goes wrong',expanded:false})).toBeTruthy();
});

it('keeps the expanded topic and updates reading labels when language changes at large font scale', async () => {
  jest.spyOn(Native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
  const page = () => <PaperProvider settings={{ icon: () => null }}><HelpScreen /></PaperProvider>;
  const view = await render(page());
  await fireEvent.press(screen.getByRole('button', { name: helpTopics[0].title[0] }));
  expect(screen.getByRole('button', { name: helpTopics[0].title[0], expanded: true }).props.accessibilityHint).toBe('Hide the steps for this topic');
  mockVi = true;
  await view.rerender(page());
  expect(screen.getByRole('header', { name: 'Dùng Lens dễ hơn' })).toBeTruthy();
  expect(screen.getByRole('button', { name: helpTopics[0].title[1], expanded: true }).props.accessibilityHint).toBe('Ẩn các bước của chủ đề này');
  expect(screen.getByLabelText(`1. ${helpTopics[0].steps[0][1]}`)).toBeTruthy();
  expect(screen.queryByLabelText(`1. ${helpTopics[0].steps[0][0]}`)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: helpTopics[0].title[1] }));
  expect(screen.queryByLabelText(`1. ${helpTopics[0].steps[0][1]}`)).toBeNull();
  expect(screen.getByRole('button', { name: helpTopics[0].title[1], expanded: false }).props.accessibilityHint).toBe('Hiện các bước của chủ đề này');
});
