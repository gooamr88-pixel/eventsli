import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { eventBySlug } from '../api/endpoints';
import type { TonightCard as Card } from '../api/types';
import { useSession } from '../auth/session';
import { useNow } from '../lib/countdown';
import { tools, type Lang } from '../lib/i18n';
import { queryClient } from '../lib/queryClient';
import { ctaLabel, priceLabel, scarcity, whenLabel, whereLabel } from '../lib/tonightView';
import { Cover } from './Cover';
import { openEvent } from './EventCard';
import { Icon } from './Icon';
import { haptic, Pressy } from './motion';
import { Text } from './Text';
import { colors, radius, space } from './theme';

/**
 * The rail card's poster, height ÷ width. 1.4 since 2026-12-05 (owner: "make
 * the card a bit taller so the event poster shows better"); it was 1.25.
 */
export const RAIL_POSTER = 1.4;

/**
 * ONE TAP FROM TONIGHT TO BOOKING (2026-12-04). The card opens the event page;
 * its button goes straight to choosing tickets or seats — after one quick
 * check that the app can sell this event (card or pay-the-organizer, per its
 * market), so the tap never lands on a checkout that cannot finish. When it
 * cannot, or it is free-to-attend information only, the event page opens and
 * explains.
 */
export async function bookFrom(c: Card): Promise<void> {
  haptic.commit();
  if (c.tonight.cta === 'info' || c.tonight.cta === 'soldout') { openEvent(c); return; }
  const token = useSession.getState().account?.token ?? null;
  try {
    const e = await queryClient.fetchQuery({ queryKey: ['event', c.slug], queryFn: () => eventBySlug(c.slug, token), staleTime: 60_000 });
    if (!e.purchasable || e.availability?.soldOut || e.isPast) { openEvent(c); return; }
    if (e.admissionType === 'general') router.push({ pathname: '/event/[slug]/tickets', params: { slug: c.slug } });
    else router.push({ pathname: '/event/[slug]/seats', params: { slug: c.slug } });
  } catch {
    openEvent(c);
  }
}

/** The time chip: a pulsing dot for "On now", coral otherwise. */
/**
 * The time chip: a pulsing dot for "On now", coral otherwise. It never runs
 * past its card (2026-12-05: the first "Coming up" card's "Sat 12 Dec · 8:00
 * PM" was cut by the edge): it is bounded by what holds it, and the words
 * shrink a little to fit before they would be cut.
 */
function When({ c, lang, now, onPoster = false }: { c: Card; lang: Lang; now: number; onPoster?: boolean }) {
  const live = c.tonight.live;
  const { row } = tools(lang);
  return (
    <View style={[styles.when, { flexDirection: row }, onPoster && styles.whenOnPoster, live && styles.whenLive]}>
      {live ? <View style={styles.liveDot} /> : <Icon name="clock" size={13} color={colors.accent} strokeWidth={2.2} />}
      <Text variant="caption" weight="bold" color={live ? colors.white : colors.accent} rtl={lang === 'ar'} numberOfLines={1}
        adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.3} style={styles.whenText}>{whenLabel(c, lang, now)}</Text>
    </View>
  );
}

function Cta({ c, lang, compact }: { c: Card; lang: Lang; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const off = c.tonight.cta === 'soldout';
  const label = ctaLabel(c, lang);
  return (
    <Pressy accessibilityRole="button" accessibilityLabel={`${label}: ${c.title}`} disabled={busy || off}
      onPress={() => { setBusy(true); void bookFrom(c).finally(() => setBusy(false)); }}
      scale={0.95} style={[styles.cta, compact && styles.ctaCompact, off && styles.ctaOff]}>
      {busy ? <ActivityIndicator size="small" color={colors.onHighlight} /> : (
        <Text variant="small" weight="bold" color={off ? colors.muted : colors.onHighlight} numberOfLines={1}>{label}</Text>
      )}
    </Pressy>
  );
}

/**
 * Tonight's card, two shapes: `rail` (Home's band, the poster on top) and
 * `row` (the Tonight screen, the poster beside). Flyers are shown WHOLE at
 * 4:5 — they carry their own lettering (owner, 2026-12-03).
 */
export function TonightCard({ c, lang, shape = 'row', width }: { c: Card; lang: Lang; shape?: 'row' | 'rail'; width?: number }) {
  const { rtl, row } = tools(lang);
  const price = priceLabel(c, lang);
  const few = scarcity(c, lang);
  const where = whereLabel(c, lang);
  // One clock per card, a minute apart: "In 40 min" stays true on an open screen.
  const now = useNow(60_000);
  const label = [c.title, whenLabel(c, lang, now), where, price, few].filter(Boolean).join(', ');

  if (shape === 'rail') {
    const w = width ?? 168;
    return (
      <Pressy accessibilityRole="button" accessibilityLabel={label} onPress={() => openEvent(c)} scale={0.97} style={[styles.rail, { width: w }]}>
        <Cover uri={c.coverUrl} title={c.title} blurred={c.blurredCover} style={{ width: w, height: Math.round(w * RAIL_POSTER), borderRadius: 16 }} size={w} />
        <View style={[styles.railChip, { alignItems: rtl ? 'flex-end' : 'flex-start' }]}><When c={c} lang={lang} now={now} onPoster /></View>
        <View style={{ gap: 2, paddingTop: space.sm }}>
          <Text variant="label" numberOfLines={2} style={rtl ? { textAlign: 'right' } : null}>{c.title}</Text>
          {where ? <Text variant="caption" color={colors.subtle} numberOfLines={1} rtl={rtl}>{where}</Text> : null}
          <View style={{ flexDirection: row, alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {price ? <Text variant="small" weight="bold" rtl={rtl}>{price}</Text> : null}
            {few ? <Text variant="caption" weight="semibold" color={colors.accent} rtl={rtl}>{few}</Text> : null}
          </View>
        </View>
        <View style={{ marginTop: space.sm }}><Cta c={c} lang={lang} compact /></View>
      </Pressy>
    );
  }

  return (
    <Pressy accessibilityRole="button" accessibilityLabel={label} onPress={() => openEvent(c)} scale={0.98} style={[styles.row, { flexDirection: row }]}>
      <Cover uri={c.coverUrl} title={c.title} blurred={c.blurredCover} style={styles.poster} size={88} />
      <View style={styles.body}>
        <View style={{ flexDirection: row }}><When c={c} lang={lang} now={now} /></View>
        <Text variant="label" numberOfLines={2} style={rtl ? { textAlign: 'right' } : null}>{c.title}</Text>
        {where ? (
          <View style={{ flexDirection: row, alignItems: 'center', gap: 4 }}>
            <Icon name="pin" size={13} color={colors.subtle} strokeWidth={2} />
            <Text variant="caption" color={colors.subtle} numberOfLines={1} rtl={rtl} style={{ flexShrink: 1 }}>{where}</Text>
          </View>
        ) : null}
        <View style={[styles.foot, { flexDirection: row }]}>
          <View style={{ flexShrink: 1, gap: 1 }}>
            {price ? <Text variant="small" weight="bold" rtl={rtl} numberOfLines={1}>{price}</Text> : null}
            {few ? <Text variant="caption" weight="semibold" color={colors.accent} rtl={rtl} numberOfLines={1}>{few}</Text> : null}
          </View>
          <Cta c={c} lang={lang} />
        </View>
      </View>
    </Pressy>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md, padding: space.md, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  poster: { width: 88, height: 110, borderRadius: 14 },
  body: { flex: 1, minWidth: 0, gap: 4 },
  foot: { marginTop: 'auto', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.sm, paddingTop: 4 },
  rail: { gap: 0 },
  // Both edges set, so the chip can never be wider than the poster.
  railChip: { position: 'absolute', top: 8, left: 8, right: 8 },
  when: { alignSelf: 'flex-start', maxWidth: '100%', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.coral50 },
  whenOnPoster: { alignSelf: 'auto', backgroundColor: colors.white, shadowColor: '#111018', shadowOpacity: 0.16, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  whenText: { flexShrink: 1 },
  whenLive: { backgroundColor: colors.accent },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.highlight },
  cta: { minHeight: 44, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  ctaCompact: { minHeight: 44, alignSelf: 'stretch' },
  ctaOff: { backgroundColor: colors.bgSunken },
});
