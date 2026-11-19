import { useState } from 'react';
import { Platform, TextInput, Text } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { KeyboardSafeDialog } from '../KeyboardSafeDialog';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const mockKeyboardBehaviors: Array<string | undefined> = [];
jest.mock('react-native/Libraries/Components/Keyboard/KeyboardAvoidingView', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: ({ behavior, children, ...props }: any) => {
    mockKeyboardBehaviors.push(behavior);
    return <View {...props}>{children}</View>;
  } };
});

function Form({ inline = false }: { inline?: boolean }) {
  const [value, setValue] = useState('');
  const [name, setName] = useState('');
  return <PaperProvider><KeyboardSafeDialog visible inline={inline} busy={false} onClose={() => {}} placement="bottom"
    actions={<Text>Save</Text>}>
    <TextInput accessibilityLabel="Name" value={name} onChangeText={setName} />
    <TextInput accessibilityLabel="Document content" value={value} onChangeText={setValue} multiline /></KeyboardSafeDialog></PaperProvider>;
}

it.each([false, true])('uses overlap padding and retains edits while switching fields (inline=%s)', async inline => {
  jest.replaceProperty(Platform, 'OS', 'android');
  try {
    mockKeyboardBehaviors.length = 0;
    await render(<Form inline={inline} />);
    // Padding handles edge-to-edge IME overlap without feeding a resized height back into itself.
    expect(mockKeyboardBehaviors.length).toBeGreaterThan(0);
    expect(mockKeyboardBehaviors.every(behavior => behavior === 'padding')).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Họp dự án');
    const input = screen.getByLabelText('Document content');
    await fireEvent(input, 'focus');
    await fireEvent.changeText(input, 'Cuộc họp ngày mai');
    expect(screen.getByLabelText('Document content')).toHaveDisplayValue('Cuộc họp ngày mai');
    await fireEvent(screen.getByLabelText('Name'), 'focus');
    expect(screen.getByLabelText('Name')).toHaveDisplayValue('Họp dự án');
    expect(screen.getByLabelText('Document content')).toHaveDisplayValue('Cuộc họp ngày mai');
    expect(screen.getByText('Save')).toBeTruthy();
  } finally { jest.restoreAllMocks(); }
});
