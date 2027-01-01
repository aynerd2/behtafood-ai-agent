// The assistant's Text and TextInput: React Native's own, plus two things from
// the host's theme. `fonts.pick` may choose another font for a text whose
// letters the normal one lacks (Hausa, Yoruba, Igbo), and `maxFontScale` is the
// most the phone's text-size setting may enlarge text.

import React, { type ComponentPropsWithRef, type ReactNode } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, type StyleProp, type TextStyle } from 'react-native';
import { useAssistantTheme } from './theme';

/** All the words inside a Text, including nested ones. */
function wordsOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(wordsOf).join('');
  return React.isValidElement<{ children?: ReactNode }>(node) ? wordsOf(node.props.children) : '';
}

function usePickedFont(words: string, style: StyleProp<TextStyle>): StyleProp<TextStyle> {
  const { fonts } = useAssistantTheme();
  const family = StyleSheet.flatten(style)?.fontFamily;
  if (!family || !fonts.pick) return style;
  const picked = fonts.pick(words, family);
  return picked === family ? style : [style, { fontFamily: picked }];
}

/** `sample`: choose the font for this longer text, so parts of one reply never differ. */
export function Text({ sample, style, ...props }: ComponentPropsWithRef<typeof RNText> & { sample?: string }) {
  const { maxFontScale } = useAssistantTheme();
  const picked = usePickedFont(sample ?? wordsOf(props.children), style);
  return <RNText maxFontSizeMultiplier={maxFontScale} {...props} style={picked} />;
}

export function TextInput({ style, ...props }: ComponentPropsWithRef<typeof RNTextInput>) {
  const { maxFontScale } = useAssistantTheme();
  const picked = usePickedFont(props.value || props.placeholder || '', style);
  return <RNTextInput maxFontSizeMultiplier={maxFontScale} {...props} style={picked} />;
}
