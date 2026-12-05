import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Icon } from './Icon';
import { Pressy } from './motion';
import { Text } from './Text';
import { colors, fonts, gradients, space } from './theme';

/**
 * "HOSTING AN EVENT?" — the way in to posting an event, where people already
 * are (owner, 2026-12-05: "a first-time user must be able to find out they
 * can post an event from the app … outside the Profile menu, on Home and in
 * Explore"). The whole card is one button to Post an event (/host), which
 * asks a signed-out person to sign in first.
 */
export function PostEventPromo({ compact = false }: { compact?: boolean }) {
  return (
    <Pressy accessibilityRole="button" accessibilityLabel="Hosting an event? Post it on Eventsli for free."
      accessibilityHint="Opens Post an event" onPress={() => router.push('/host')} scale={0.98}
      style={[styles.card, compact && styles.compact]}>
      <LinearGradient colors={[...gradients.night]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.glow} pointerEvents="none" />
      <View style={styles.icon}><Icon name="calendarPlus" size={compact ? 22 : 26} color={colors.onHighlight} strokeWidth={2.2} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.kicker}>FREE TO POST</Text>
        <Text style={[styles.title, compact && { fontSize: 17, lineHeight: 22 }]}>Hosting an event?</Text>
        {!compact ? <Text style={styles.body}>Share it on Eventsli and help people find it. It takes a few minutes.</Text> : null}
        <View style={styles.cta}>
          <Text style={styles.ctaText}>Post an event</Text>
          <Icon name="arrow" size={15} color={colors.onHighlight} strokeWidth={2.4} />
        </View>
      </View>
    </Pressy>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, padding: space.lg, borderRadius: 22, overflow: 'hidden' },
  compact: { padding: space.md, borderRadius: 18 },
  glow: { position: 'absolute', right: -50, bottom: -70, width: 170, height: 170, borderRadius: 85, backgroundColor: 'rgba(255,65,75,0.32)' },
  icon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  kicker: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1, color: colors.sun300 },
  title: { fontFamily: fonts.displayBlack, fontSize: 20, lineHeight: 25, color: colors.white, letterSpacing: -0.3 },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: 'rgba(255,255,255,0.82)' },
  cta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginTop: space.sm, minHeight: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: colors.highlight },
  ctaText: { fontFamily: fonts.bold, fontSize: 14, color: colors.onHighlight },
});
