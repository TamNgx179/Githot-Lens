import React from 'react';
import { PaperProvider, MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import { render, screen, fireEvent, cleanup } from '@testing-library/react-native';
import { HelpScreen } from '../screens/HelpScreen';
import { helpTopics } from '../content';
let mockVi = false;
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({ usePreferences: () => ({ t: (en: string, vi: string) => mockVi ? vi : en }) }));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('../../../shared/components/ClayIllustration', () => ({ ClayIllustration: () => null }));
afterEach(() => { cleanup(); mockVi=false; });
it.each([false, true])('opens and collapses topics in language vi=%s without requests', async vi => {
  mockVi=vi;
  const network=jest.spyOn(global,'fetch').mockRejectedValue(new Error('offline'));
  await render(<PaperProvider theme={vi?MD3DarkTheme:MD3LightTheme} settings={{icon:()=>null}}><HelpScreen/></PaperProvider>);
  const title=helpTopics[0].title[vi?1:0], firstStep=helpTopics[0].steps[0][vi?1:0];
  expect(screen.queryByText(firstStep)).toBeNull();
  await fireEvent.press(screen.getByRole('button',{name:title}));
  expect(screen.getByText(firstStep)).toBeTruthy();
  expect(screen.getByRole('button',{name:title,expanded:true})).toBeTruthy();
  await fireEvent.press(screen.getByRole('button',{name:helpTopics[1].title[vi?1:0]}));
  expect(screen.queryByText(firstStep)).toBeNull();
  expect(network).not.toHaveBeenCalled();network.mockRestore();
});
it('exposes all recovery and privacy instructions with no duplicate topic ids', async()=>{
  await render(<PaperProvider settings={{icon:()=>null}}><HelpScreen/></PaperProvider>);
  expect(new Set(helpTopics.map(t=>t.id)).size).toBe(helpTopics.length);
  for(const topic of helpTopics){
    await fireEvent.press(screen.getByRole('button',{name:topic.title[0]}));
    for(const step of topic.steps) expect(screen.getByText(step[0])).toBeTruthy();
  }
  await fireEvent.press(screen.getByRole('button',{name:'When something goes wrong'}));
  expect(screen.getByRole('button',{name:'When something goes wrong',expanded:false})).toBeTruthy();
});
