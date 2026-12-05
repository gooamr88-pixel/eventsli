import { Platform, type TextStyle } from 'react-native';

import { colors } from './theme';

/**
 * Every text box's cursor and selection in the brand coral — Android drew its
 * own teal one (2026-12-04, owner's sign-in screenshot: "why words are
 * terrible"). Spread onto each <TextInput> before its own props.
 */
export const inputColors = {
  cursorColor: colors.accent,
  selectionColor: Platform.OS === 'ios' ? colors.accent : colors.coral200,
  selectionHandleColor: colors.accent,
} as const;

/**
 * Android puts Inter's extra "font padding" above the letters, so typed and
 * placeholder text sat high in its box, out of line with the icon beside it.
 * Off, and centred, the words sit in the middle as on iPhone.
 */
export const inputText: TextStyle = Platform.OS === 'android' ? { includeFontPadding: false, textAlignVertical: 'center' } : {};
