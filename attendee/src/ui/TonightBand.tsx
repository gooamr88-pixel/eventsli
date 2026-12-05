import { router } from 'expo-router';
import { type ComponentRef, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { TonightFeed } from '../api/types';
import { useT } from '../lib/i18n';
import { bandPick, placeName } from '../lib/tonightView';
import { Icon } from './Icon';
import { Container } from './layout';
import { Pressy, Skeleton } from './motion';
import { Text } from './Text';
import { TonightCard } from './TonightCard';
import { colors, space } from './theme';

/**
 * TONIGHT ON HOME (2026-12-04): open Eventsli and see what's on tonight and
 * tomorrow near you within the first screen, each with its booking button.
 * The most immediate cards first (now and soon, tonight, then tomorrow); when
 * nothing is on that soon, the weekend or what's next — never an empty box.
 * "See all" opens the full Tonight screen.
 */
export function TonightBand({ feed, loading, city, gutter, width }: {
  feed: TonightFeed | undefined; loading: boolean; city?: string | null; gutter: number; width: number;
}) {
  const { t, lang, rtl, row, forward } = useT();
  const pick = bandPick(feed);
  // In Arabic the first card sits on the right, so the rail starts scrolled to its end.
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  if (loading) {
    return (
      <View style={styles.wrap}>
        <Container><Skeleton height={24} width={200} round={8} /></Container>
        <ScrollView horizontal scrollEnabled={false} contentContainerStyle={{ paddingHorizontal: gutter, gap: space.md, marginTop: space.md }}>
          {[0, 1, 2].map((i) => <Skeleton key={i} width={width} height={Math.round(width * 1.25) + 110} round={16} />)}
        </ScrollView>
      </View>
    );
  }
  if (!pick) return null;
  const place = placeName(feed, lang, city);
  const hasLive = pick.events.some((e) => e.tonight.live);

  return (
    <View style={styles.wrap}>
      <Container>
        <Pressy accessibilityRole="button" accessibilityLabel={`${t(pick.title, { city: place })}. ${t('seeAll')}`}
          onPress={() => router.push('/tonight')} scale={0.99} style={[styles.head, { flexDirection: row }]}>
          <View style={[styles.title, { flexDirection: row }]}>
            <View style={styles.bar} />
            <Text variant="section" rtl={rtl} numberOfLines={1} style={{ flexShrink: 1 }}>{t(pick.title, { city: place })}</Text>
            {hasLive ? <View style={styles.live}><View style={styles.liveDot} /></View> : null}
          </View>
          <View style={[styles.more, { flexDirection: row }]}>
            <Text variant="small" weight="semibold" color={colors.accent} rtl={rtl}>{t('seeAll')}</Text>
            <Icon name={forward} size={16} color={colors.accent} strokeWidth={2.4} />
          </View>
        </Pressy>
      </Container>
      <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => { if (rtl) rail.current?.scrollToEnd({ animated: false }); }}
        contentContainerStyle={{ paddingHorizontal: gutter, gap: space.md, paddingTop: space.md, flexDirection: row }}>
        {pick.events.map((e) => <TonightCard key={e.id} c={e} lang={lang} shape="rail" width={width} />)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: space.xxl },
  head: { alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 44 },
  title: { alignItems: 'center', gap: 10, flexShrink: 1 },
  bar: { width: 4, height: 22, borderRadius: 2, backgroundColor: colors.highlight },
  more: { alignItems: 'center', gap: 4 },
  live: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.coral100, alignItems: 'center', justifyContent: 'center' },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
});
