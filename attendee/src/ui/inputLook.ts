import { Platform, type TextStyle, type ViewStyle } from 'react-native';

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
/**
 * THE FIELD LOOK (owner, 2026-12-05: "every field a clear border, taller,
 * more padding, darker and larger text, a lighter but visible placeholder,
 * an obvious focus state"). One look for typed fields (ui/Field) and for the
 * boxes that open a picker (a date, a time, a country), so they line up.
 */
export const FIELD = {
  border: '#c9c9d1',
  borderFocus: colors.accent,
  bg: colors.white,
  bgFocus: colors.white,
  placeholder: '#7d7d88',
  text: colors.text,
  height: 56,
} as const;

export const fieldBox: ViewStyle = {
  minHeight: FIELD.height,
  paddingHorizontal: 18,
  borderRadius: 14,
  borderWidth: 1.5,
  borderColor: FIELD.border,
  backgroundColor: FIELD.bg,
};

/** Focused: the coral edge and a soft coral glow. */
export const fieldFocus: ViewStyle = {
  borderColor: FIELD.borderFocus,
  borderWidth: 2,
  shadowColor: colors.accent,
  shadowOpacity: 0.18,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 0 },
  elevation: 2,
};

export const fieldTextStyle: TextStyle = { fontSize: 17, lineHeight: 22, color: FIELD.text };

export const inputText: TextStyle = Platform.OS === 'android' ? { includeFontPadding: false, textAlignVertical: 'center' } : {};
