import type { ComponentProps } from 'react';
import { Button as PaperButton, TextInput as PaperTextInput, useTheme } from 'react-native-paper';
import { glossyPrimary, surfaceDepth } from './surface-depth';

export function Button({ style, mode, disabled, loading, buttonColor, contentStyle, ...props }: ComponentProps<typeof PaperButton>) {
  const { colors, dark } = useTheme();
  const interactive = !disabled && !loading;
  const raised = mode === 'contained' || mode === 'contained-tonal' || mode === 'elevated' || mode === 'outlined';
  const primary = mode === 'contained' && !dark && !buttonColor;
  return <PaperButton {...props} mode={mode} disabled={disabled} loading={loading}
    contentStyle={[{ minHeight: 48, paddingVertical: 0 }, contentStyle]}
    buttonColor={buttonColor ?? (interactive ? primary ? glossyPrimary : mode === 'outlined' ? colors.surface : undefined : undefined)}
    style={[raised && { borderRadius: 18, borderWidth: mode === 'outlined' ? 1 : 0,
      borderColor: colors.outlineVariant }, interactive && raised && surfaceDepth(dark, primary ? 'primary' : 'control'), style]} />;
}

export const TextInput = Object.assign(
  function DepthTextInput({ style, outlineStyle, mode, disabled, editable, ...props }: ComponentProps<typeof PaperTextInput>) {
    const { dark } = useTheme();
    const recessed = mode === 'outlined' && !disabled && editable !== false;
    const naturalText = !props.secureTextEntry
      && (!props.keyboardType || props.keyboardType === 'default')
      && (!props.inputMode || props.inputMode === 'text');
    return <PaperTextInput dense={!props.multiline} {...props} mode={mode} disabled={disabled} editable={editable}
      autoCorrect={props.autoCorrect ?? naturalText}
      spellCheck={props.spellCheck ?? (props.autoCorrect !== false && naturalText)}
      outlineStyle={[mode === 'outlined' && { borderRadius: 14 }, recessed && surfaceDepth(dark, 'field'), outlineStyle]} style={[{ fontSize: 14 }, style]} />;
  },
  { Icon: PaperTextInput.Icon, Affix: PaperTextInput.Affix },
);
