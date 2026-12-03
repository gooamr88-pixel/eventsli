import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Cover } from './Cover';
import { colors, space } from './theme';

/**
 * The top of a ticket: the event's flyer WHOLE, small, beside the words —
 * over a blurred, darkened copy of itself (2026-12-03, owner, of the My
 * Tickets card: "flyer appear terrible"). A flyer is a poster with its own
 * lettering; cropped to a wide strip it lost heads and its own title.
 * Never cropped here: the small poster is 4:5, like the flyer.
 *
 * `children` sit to the right, on dark: use white / light text.
 */
export function FlyerBand({ uri, title, children, style }: { uri: string | null; title: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.band, style]}>
      <Cover uri={uri} title={title} blurred size={120} style={styles.back} />
      <LinearGradient colors={['rgba(17,16,24,0.78)', 'rgba(17,16,24,0.62)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.posterShadow}>
        <Cover uri={uri} title={title} size={72} style={styles.poster} />
      </View>
      <View style={styles.words}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  band: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, overflow: 'hidden', backgroundColor: colors.night },
  back: { position: 'absolute', top: -30, left: -30, right: -30, bottom: -30, borderRadius: 0 },
  posterShadow: { borderRadius: 10, shadowColor: '#000000', shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  poster: { width: 72, height: 90, borderRadius: 10 },
  words: { flex: 1, gap: 3 },
});
