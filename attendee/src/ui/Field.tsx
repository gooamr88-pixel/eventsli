import { forwardRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';
import { colors, fonts, space } from './theme';
import { FIELD, fieldBox, fieldFocus, fieldTextStyle, inputColors, inputText } from './inputLook';

type Props = TextInputProps & {
  label: string;
  icon?: IconName;
  error?: string | null;
  /** A password: masked, with a show/hide button. */
  secret?: boolean;
  /** A quiet line under the box ("Kept private", "120 / 2000"). */
  hint?: string;
};

/**
 * A labelled input. The label is real text above the box, not a placeholder
 * that vanishes on typing. The look (2026-12-05): a clear border, 56 tall,
 * 17-point near-black text, a lighter placeholder, and a coral edge with a
 * soft glow while typing (inputLook FIELD).
 */
export const Field = forwardRef<TextInputInstance, Props>(function Field({ label, icon, error, secret = false, hint, style, onFocus, onBlur, multiline, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.wrap}>
      <Text variant="small" weight="semibold" color={colors.text}>{label}</Text>
      <View style={[styles.box, multiline && styles.boxMulti, focused && fieldFocus, error ? styles.boxError : null]}>
        {icon ? <Icon name={icon} size={20} color={focused ? colors.accent : colors.muted} /> : null}
        <TextInput
          {...inputColors}
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={FIELD.placeholder}
          secureTextEntry={secret && !shown}
          style={[styles.input, inputText, multiline && styles.inputMulti, style]}
          maxFontSizeMultiplier={1.6}
          multiline={multiline}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          {...rest}
        />
        {secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? 'Hide password' : 'Show password'}
            onPress={() => setShown((v) => !v)}
            hitSlop={8}
          >
            <Icon name={shown ? 'eyeOff' : 'eye'} size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.errorRow}>
          <Icon name="alert" size={14} color={colors.danger} strokeWidth={2.2} />
          <Text variant="caption" color={colors.danger} accessibilityLiveRegion="polite" style={{ flex: 1 }}>{error}</Text>
        </View>
      ) : hint ? <Text variant="caption" color={colors.muted}>{hint}</Text> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  box: { ...fieldBox, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  boxMulti: { alignItems: 'flex-start', paddingTop: 4 },
  boxError: { borderColor: colors.danger, borderWidth: 2, backgroundColor: '#fffafa' },
  input: { flex: 1, fontFamily: fonts.medium, ...fieldTextStyle, paddingVertical: 14 },
  inputMulti: { minHeight: 120, textAlignVertical: 'top' },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
