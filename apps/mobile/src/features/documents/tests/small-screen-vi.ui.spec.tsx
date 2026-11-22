import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { ChatScreen } from '../../chat/screens/ChatScreen';
import type { ChatService } from '../../chat/services/chat-service';
import { ragUiFixture } from './rag-ui-fixture';

/**
 * Week 6 (Jest only, not native layout proof): Chat/Documents on a 320 dp screen with 200% font,
 * Vietnamese copy and an open keyboard. Real rendering on devices is out of scope for this check.
 */
let mockLanguage: 'en' | 'vi' = 'vi';
jest.mock('../../../shared/preferences/PreferencesProvider', () => ({
  usePreferences: () => ({ language: mockLanguage, t: (en: string, vi?: string) => (mockLanguage === 'vi' ? vi : en) || en }),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

beforeEach(() => {
  mockLanguage = 'vi';
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
});
afterEach(() => jest.restoreAllMocks());

const wrap = (node: React.ReactElement) => <PaperProvider settings={{ icon: () => null }}>{node}</PaperProvider>;

it('chooses and saves pages in Vietnamese on a narrow, large-font screen', async () => {
  const setup = ragUiFixture();
  await render(wrap(<DocumentsScreen service={setup.documents} ragTools={setup.tools} />));
  await fireEvent.press(await screen.findByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Dùng tài liệu' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Trang 2' }));
  expect(screen.getByText('Chưa lưu lựa chọn.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu lựa chọn' }));
  await waitFor(() => expect(screen.getByText('Đã lưu lựa chọn.')).toBeTruthy());
  expect(screen.queryByText('Selection saved.')).toBeNull();
  expect(setup.requestConsent).not.toHaveBeenCalled();
});

it('keeps the paste-text dialog inputs and validation usable in Vietnamese', async () => {
  const setup = ragUiFixture();
  await render(wrap(<DocumentsScreen service={setup.documents} />));
  await fireEvent.press(await screen.findByRole('button', { name: 'Dán văn bản' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu' }));
  expect(await screen.findByText('Nhập tên từ 1–200 ký tự.')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Ví dụ: Ghi chú bài giảng'), 'Ghi chú tiếng Việt');
  await fireEvent.changeText(screen.getByPlaceholderText('Dán nội dung'), 'Lịch họp thứ Hai 9:00 – phòng 2.');
  expect(screen.getByText('32/50.000')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu' }));
  await waitFor(async () => expect((await setup.documents.list()).map((document) => document.name)).toContain('Ghi chú tiếng Việt'));
});

it('changes the language of a mounted Documents screen without losing its selection', async () => {
  const setup = ragUiFixture();
  const renderScreen = () => wrap(<DocumentsScreen service={setup.documents} ragTools={setup.tools} />);
  const view = await render(renderScreen());
  await fireEvent.press(await screen.findByRole('button', { name: 'Lecture notes' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Dùng tài liệu' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Trang 2' }));
  mockLanguage = 'en';
  await view.rerender(renderScreen());
  expect(screen.getByRole('checkbox', { name: 'Select page 2', checked: true })).toBeTruthy();
  expect(screen.queryByText('Chưa lưu lựa chọn.')).toBeNull();
});

it('keeps the typed chat prompt when focusing the composer and switching languages', async () => {
  const service = {
    list: jest.fn(async () => []), read: jest.fn(), subscribe: jest.fn(() => () => {}), cancel: jest.fn(),
  } as unknown as ChatService;
  const renderScreen = () => wrap(<ChatScreen service={service} />);
  const view = await render(renderScreen());
  await waitFor(() => expect(service.list).toHaveBeenCalled());
  await fireEvent.press(screen.getByRole('button', { name: 'Công cụ trò chuyện' }));
  const composer = screen.getByPlaceholderText('Nhắn cho Lens');
  await fireEvent(composer, 'focus');
  expect(screen.queryByRole('menu')).toBeNull();
  await fireEvent.changeText(composer, 'Tóm tắt trang hai giúp tôi.');
  mockLanguage = 'en';
  await view.rerender(renderScreen());
  expect(screen.getByPlaceholderText('Message Lens').props.value).toBe('Tóm tắt trang hai giúp tôi.');
  expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
});

describe('chat/documents keyboard and touch-size source invariants (not native layout proof)', () => {
  const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');
  const sources = {
    chat: read('../../chat/screens/ChatScreen.tsx'),
    documents: read('../screens/DocumentsScreen.tsx'),
    importPanel: read('../components/DocumentImportPanel.tsx'),
  };

  it('keeps taps working and content reachable while the keyboard is open', () => {
    expect(sources.chat).toContain('KeyboardAvoidingView');
    for (const source of [sources.chat, sources.documents]) {
      expect(source).toContain('keyboardShouldPersistTaps="handled"');
      expect(source).toContain('insets.bottom');
    }
    expect(sources.documents).toContain('KeyboardSafeDialog');
  });

  it('uses 48 dp touch targets and no fixed widths that overflow a 320 dp screen', () => {
    for (const source of Object.values(sources)) {
      expect(source).toContain('minHeight: 48');
      for (const match of source.matchAll(/\b(?:width|minWidth):\s*(\d+)/g)) expect(Number(match[1])).toBeLessThanOrEqual(320);
    }
  });

  it('gives every translated call a Vietnamese string', () => {
    for (const source of Object.values(sources)) {
      expect(source).not.toMatch(/\bt\(\s*(['`])[^'`]*\1\s*\)/);
    }
  });
});
