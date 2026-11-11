import type { ComponentProps } from 'react';
import { Button as PaperButton, TextInput as PaperTextInput, useTheme } from 'react-native-paper';
import { glossyPrimary, surfaceDepth } from './surface-depth';

export function Button({ style, mode, disabled, loading, buttonColor, ...props }: ComponentProps<typeof PaperButton>) {
  const { dark } = useTheme();
  const glossy = !disabled && !loading;
  const raised = mode === 'contained' || mode === 'contained-tonal' || mode === 'elevated' || mode === 'outlined';
  return <PaperButton {...props} mode={mode} disabled={disabled} loading={loading}
    buttonColor={buttonColor ?? (glossy && mode === 'contained' && !dark ? glossyPrimary : undefined)}
    style={[raised && glossy && surfaceDepth(dark, mode === 'outlined' ? 'card' : 'control'), style]} />;
}

export const TextInput = Object.assign(
  function DepthTextInput({ style, outlineStyle, mode, disabled, editable, ...props }: ComponentProps<typeof PaperTextInput>) {
    const { dark } = useTheme();
    const recessed = mode === 'outlined' && !disabled && editable !== false;
    const naturalText = !props.secureTextEntry
      && (!props.keyboardType || props.keyboardType === 'default')
      && (!props.inputMode || props.inputMode === 'text');
    return <PaperTextInput {...props} mode={mode} disabled={disabled} editable={editable}
      autoCorrect={props.autoCorrect ?? naturalText}
      spellCheck={props.spellCheck ?? (props.autoCorrect !== false && naturalText)}
      outlineStyle={[recessed && surfaceDepth(dark, 'field'), outlineStyle]} style={style} />;
  },
  { Icon: PaperTextInput.Icon, Affix: PaperTextInput.Affix },
);
