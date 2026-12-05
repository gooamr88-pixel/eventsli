import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { FLAG_SVGS } from './flagSvgs';
import { Text } from './Text';
import { colors } from './theme';

/**
 * A country's real flag (owner, 2026-12-05: "all countries with their
 * amazing and professional flags") — the website's own SVG set, drawn in the
 * app, offline. 3:2, softly rounded, with a hairline edge so white flags
 * (Japan, Cyprus) still read as flags on a white sheet.
 *
 * An unknown code gets a neutral tile with the code in it, never a broken
 * picture. Decorative: the country's NAME is said by whatever holds it.
 */
export function Flag({ code, width = 28, style }: { code: string | null | undefined; width?: number; style?: StyleProp<ViewStyle> }) {
  const height = Math.round((width * 2) / 3);
  const svg = code ? FLAG_SVGS[code.toUpperCase()] : undefined;
  return (
    <View style={[styles.frame, { width, height, borderRadius: Math.max(3, Math.round(width / 9)) }, style]}
      accessible={false} importantForAccessibility="no-hide-descendants">
      {svg ? (
        <SvgXml xml={svg} width={width} height={height} preserveAspectRatio="xMidYMid slice" />
      ) : (
        <Text style={[styles.code, { fontSize: Math.max(8, Math.round(height * 0.5)) }]} maxFontSizeMultiplier={1}>
          {(code ?? '').toUpperCase().slice(0, 2)}
        </Text>
      )}
      <View style={[StyleSheet.absoluteFill, styles.edge, { borderRadius: Math.max(3, Math.round(width / 9)) }]} pointerEvents="none" />
    </View>
  );
}

/** Whether the app holds a flag for this code. */
export const hasFlag = (code: string | null | undefined) => Boolean(code && FLAG_SVGS[code.toUpperCase()]);

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center' },
  edge: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(17,16,24,0.18)' },
  code: { color: colors.muted, fontWeight: '700' },
});
