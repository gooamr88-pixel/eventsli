import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { trending } from '@/api/endpoints';
import { useSession } from '@/auth/session';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Logo } from '@/ui/Logo';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

/**
 * The welcome: a tilted wall of REAL Eventsli posters across the top, fading
 * into the night; the logo; "Your City. Your Experiences."; Get Started and
 * Sign In.
 *
 * MANY posters, small, not one flyer full-bleed (2026-12-02, owner: "UX-UI
 * very terrible"): a single flyer made the welcome one organizer's advert —
 * its phone number and all — and its printed words ran into the headline.
 * Still never stock photos (2026-11-28). Fewer than three covers, or no
 * signal yet: the drawn stage light stands in. No page dots — there are no
 * pages to swipe.
 *
 * Get Started marks the welcome as seen and the guard sends the phone Home.
 * Sign In leaves it unseen: signing in marks it, and both guards drop together.
 */
export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const hot = useQuery({ queryKey: ['trending'], queryFn: trending });
  const covers = (hot.data?.events ?? []).filter((e) => e.coverUrl && !e.blurredCover && !e.isPrivate).map((e) => e.coverUrl as string).slice(0, 9);
  const wallH = Math.round(height * 0.6);
  return (
    <View style={styles.root}>
      {/* Night where the wall fades out, the brand's wine only at the foot —
          so there is no band where the posters end. */}
      <LinearGradient colors={[colors.night, colors.night, '#3a0c18']} locations={[0, 0.6, 1]} style={StyleSheet.absoluteFill} />
      {covers.length >= 3 ? <PosterWall covers={covers} width={width} height={wallH} top={insets.top} /> : <StageLight />}
      <View style={[styles.logo, { top: insets.top + space.md }]}><Logo height={30} onDark /></View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
        <Text style={styles.headline} color={colors.white} accessibilityRole="header">
          Your City.{'\n'}Your Experiences.
        </Text>
        <Text variant="body" color="rgba(255,255,255,0.85)" style={{ fontSize: 17, lineHeight: 25, marginBottom: space.md }}>
          Discover concerts, nights out and more — and keep every ticket on your phone.
        </Text>
        <Button label="Get Started" variant="highlight" onPress={() => { void useSession.getState().finishOnboarding(); }} />
        <Button label="Sign In" variant="onDark" onPress={() => router.push('/sign-in')} />
      </View>
    </View>
  );
}

/**
 * Four columns of small posters (4:5), every other one set higher, the whole
 * wall turned a little, dimmed so it reads as a texture of events rather
 * than one flyer to study, and faded into the night at its foot — with a
 * dark band at the top so the logo sits on something calm. The covers repeat
 * to fill the places when there are fewer. Decorative.
 */
function PosterWall({ covers, width, height, top }: { covers: string[]; width: number; height: number; top: number }) {
  const colW = Math.round(width * 0.3);
  const posterH = Math.round(colW * 1.25);
  const gap = 8;
  const at = (i: number) => covers[i % covers.length];
  return (
    <View style={[styles.wall, { height }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.wallTilt, { left: -colW * 0.45, top: -posterH * 0.5, gap }]}>
        {[0, 1, 2, 3].map((col) => (
          <View key={col} style={{ gap, marginTop: col % 2 ? -posterH * 0.45 : 0 }}>
            {[0, 1, 2, 3].map((row) => (
              <Cover key={row} uri={at(col * 4 + row + col)} size={colW} style={{ width: colW, height: posterH, borderRadius: 12 }} />
            ))}
          </View>
        ))}
      </View>
      <LinearGradient colors={['rgba(17,16,24,0.5)', 'rgba(17,16,24,0.6)', colors.night]} locations={[0, 0.6, 1]} style={StyleSheet.absoluteFill} />
      <LinearGradient colors={[colors.night, 'rgba(17,16,24,0)']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top + 90 }} />
    </View>
  );
}

/** Beams from above and a crowd's raised hands in silhouette. Decorative. */
function StageLight() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice">
        <Path d="M120 0 L40 520 L200 520 Z" fill={colors.coral500} opacity={0.18} />
        <Path d="M280 0 L200 520 L360 520 Z" fill={colors.highlight} opacity={0.14} />
        <Path d="M200 0 L120 520 L280 520 Z" fill={colors.white} opacity={0.06} />
        <Circle cx={120} cy={0} r={40} fill={colors.coral500} opacity={0.5} />
        <Circle cx={280} cy={0} r={40} fill={colors.highlight} opacity={0.45} />
        <Path
          d="M0 560 Q20 500 34 470 L40 440 L46 470 Q60 520 80 540 Q96 470 104 430 L110 400 L118 432 Q126 500 150 530 Q170 480 178 455 L184 430 L190 456 Q204 520 226 540 Q244 470 252 440 L258 410 L265 442 Q276 510 300 530 Q318 480 326 452 L332 425 L338 455 Q352 520 372 540 Q386 500 392 480 L400 470 L400 800 L0 800 Z"
          fill="#07060b"
          opacity={0.92}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.night },
  bottom: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: space.xl, gap: space.md },
  wall: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  wallTilt: { position: 'absolute', flexDirection: 'row', transform: [{ rotate: '-8deg' }] },
  logo: { position: 'absolute', left: space.xl },
  // Upright: no italic face is loaded, and a phone's slanted fake looked cheap.
  headline: { fontFamily: fonts.display, fontSize: 36, lineHeight: 42, letterSpacing: -0.9 },
});
