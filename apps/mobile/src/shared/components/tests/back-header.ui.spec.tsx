import { fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { Text } from 'react-native';
import { BackHeader } from '../BackHeader';
import { HeaderNotification } from '../ScreenHeader';
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: 24, left: 0, right: 0, bottom: 16 }),
}));

it('provides a readable Vietnamese title and full touch target without duplicating the notification bell', async () => {
  const back = jest.fn();
  await render(<PaperProvider settings={{ icon: () => null }}>
    <HeaderNotification.Provider value={<Text>Duplicate bell</Text>}>
      <BackHeader title="Thông báo" label="Quay lại" onBack={back} />
    </HeaderNotification.Provider>
  </PaperProvider>);
  expect(screen.getByRole('header', { name: 'Thông báo' })).toHaveStyle({ fontSize: 24, lineHeight: 32 });
  const button = screen.getByRole('button', { name: 'Quay lại' });
  expect(screen.queryByText('Duplicate bell')).toBeNull();
  await fireEvent.press(button);
  expect(back).toHaveBeenCalledTimes(1);
});

it('retains long page titles and a trailing action in a modal-owned safe area', async () => {
  await render(<PaperProvider settings={{ icon: () => null }}><BackHeader safeTop={false}
    title="Lịch sử xử lý tài liệu của bạn" label="Quay lại" onBack={() => {}}
    trailing={<Text>Làm mới</Text>} /></PaperProvider>);
  expect(screen.getByRole('header', { name: 'Lịch sử xử lý tài liệu của bạn' })).toBeTruthy();
  expect(screen.getByText('Làm mới')).toBeTruthy();
});
