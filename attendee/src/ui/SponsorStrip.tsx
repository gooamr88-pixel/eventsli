import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';

import type { Sponsor } from '@/api/types';
import { imageUrl } from '@/lib/images';
import { colors, space } from '@/ui/theme';

/** Points per second: slow enough to read every logo as it passes. */
const SPEED = 30;
/** A short list is repeated until one set holds this many tiles, so the loop never shows a gap. */
const MIN_TILES = 6;
const TILE_W = 132;
const TILE_H = 76;

/**
 * EVENTSLI'S SPONSORS on the home screen (owner, 2026-12-02: "Home page
 * should have our website and app sponsors"). The same admin-published list
 * as the website's "Trusted by leading brands" band (GET /public/sponsors),
 * as the same white logo tiles, gliding sideways without end as the website's
 * do (PartnerCarousel.jsx). A tile with a link opens it.
 *
 * Reduce Motion on: it stands still, and is scrolled by hand.
 */
export function SponsorStrip({ sponsors, gutter }: { sponsors: Sponsor[]; gutter: number }) {
  const reduce = useReducedMotion();
  const [setW, setSetW] = useState(0);
  const x = useSharedValue(0);

  const repeats = Math.max(1, Math.ceil(MIN_TILES / sponsors.length));
  const set = Array.from({ length: repeats }, () => sponsors).flat();

  useEffect(() => {
    if (reduce || !setW) return undefined;
    x.value = 0;
    x.value = withRepeat(withTiming(-setW, { duration: (setW / SPEED) * 1000, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(x);
  }, [reduce, setW, x]);

  const glide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  if (reduce) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, { paddingHorizontal: gutter }]}>
        {sponsors.map((s) => <Tile key={s.id} sponsor={s} />)}
      </ScrollView>
    );
  }

  return (
    <View style={styles.viewport}>
      <Animated.View style={[styles.track, glide]}>
        {/* One set measured; the copy after it is what makes the seam invisible. */}
        <View style={styles.row} onLayout={(e) => setSetW(e.nativeEvent.layout.width + space.md)}>
          {set.map((s, i) => <Tile key={`${s.id}-${i}`} sponsor={s} hidden={i >= sponsors.length} />)}
        </View>
        <View style={styles.row}>
          {set.map((s, i) => <Tile key={`copy-${s.id}-${i}`} sponsor={s} hidden />)}
        </View>
      </Animated.View>
    </View>
  );
}

/** A white tile, the logo inside it; heard once by a screen reader (`hidden` for the repeats). */
function Tile({ sponsor: s, hidden = false }: { sponsor: Sponsor; hidden?: boolean }) {
  const uri = imageUrl(s.logoUrl, TILE_W);
  const link = s.linkUrl;
  return (
    <Pressable
      accessibilityRole={link ? 'link' : 'image'}
      accessibilityLabel={s.name}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      disabled={!link}
      onPress={() => { if (link) void WebBrowser.openBrowserAsync(link); }}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
    >
      {uri ? <Image source={{ uri }} style={styles.logo} contentFit="contain" transition={200} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  viewport: { overflow: 'hidden' },
  track: { flexDirection: 'row', gap: space.md },
  row: { flexDirection: 'row', gap: space.md, paddingVertical: space.xs },
  tile: {
    width: TILE_W, height: TILE_H, borderRadius: 18, padding: 12, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  logo: { width: '100%', height: '100%' },
});
