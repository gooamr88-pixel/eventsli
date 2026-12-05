import { Platform, StyleSheet, Text as RNText, type TextProps, type TextStyle } from 'react-native';

import { hasArabic } from '../lib/script';

import { arabicFont, colors, fonts, type as typeScale } from './theme';

type Variant = keyof typeof typeScale;
type Weight = keyof typeof fonts;

type Props = TextProps & {
  variant?: Variant;
  weight?: Weight;
  color?: string;
  align?: 'left' | 'center' | 'right';
  /** Arabic, right to left: the Arabic face, right-aligned unless `align` says otherwise (lib/i18n.ts). */
  rtl?: boolean;
};

/**
 * Android only: Inter's extra "font padding" above the letters pushed every
 * line down and off-centre in buttons and rows (2026-12-04, owner's sign-in
 * screenshot: "why words are terrible").
 */
const ANDROID: TextStyle | null = Platform.OS === 'android' ? { includeFontPadding: false } : null;

/**
 * Every piece of text in the app: Inter, the app's scale, dynamic type on.
 *
 * LARGER TEXT IS HONOURED up to 160% (2026-12-02, owner: "very accessible
 * and easy" across the app; it was capped at 130%). The few places with no
 * room to grow — the tab bar, a date badge on a poster — pass their own cap.
 *
 * LINES BREAK BALANCED (2026-12-04): "Sign in to see your tickets and saved
 * / events." left one word alone on the last line. Android's "balanced" and
 * iOS's "push-out" even the lines out instead.
 */
export function Text({ variant = 'body', weight, color = colors.text, align, rtl, style, children, ...rest }: Props) {
  /**
   * ARABIC WORDS GET AN ARABIC FACE (2026-12-04). Inter has no Arabic letters,
   * so an organizer's Arabic title fell back to whatever the phone had, at the
   * wrong weight. Any text that is Arabic, or any text on a screen showing
   * Arabic, is set in IBM Plex Sans Arabic at the same weight.
   */
  const arabic = rtl || (typeof children === 'string' && hasArabic(children))
    || (Array.isArray(children) && children.some((c) => typeof c === 'string' && hasArabic(c)));
  const base = weight ? fonts[weight] : typeScale[variant].fontFamily;
  const family = arabic ? arabicFont(String(StyleSheet.flatten(style)?.fontFamily ?? base)) : null;
  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      textBreakStrategy="balanced"
      lineBreakStrategyIOS="push-out"
      {...rest}
      style={[
        typeScale[variant],
        ANDROID,
        weight ? { fontFamily: fonts[weight] } : null,
        { color },
        align ? { textAlign: align } : rtl ? { textAlign: 'right' } : null,
        style,
        family ? { fontFamily: family } : null,
        rtl ? { writingDirection: 'rtl' } : null,
      ]}
    >
      {children}
    </RNText>
  );
}
