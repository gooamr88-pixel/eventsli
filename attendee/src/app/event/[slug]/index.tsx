import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import Animated, {
  FadeInDown, useAnimatedScrollHandler, useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError, messageFor } from '@/api/client';
import { eventBySlug, listEvents, notifyWhenOnSale, reportEvent, seatMap, type ReportReason } from '@/api/endpoints';
import type { EventCard as EventCardType, EventDetail, Tier } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { useSaved } from '@/hooks/useSaved';
import { useNow } from '@/lib/countdown';
import { daysUntil, eventHours, eventLongDay, eventTime, price } from '@/lib/format';
import { imageUrl } from '@/lib/images';
import { splitAbout } from '@/lib/about';
import { factLines, pickText, pickTip } from '@/lib/guideFacts';
import { clock } from '@/lib/i18n';
import { useRecent } from '@/lib/recent';
import { buildModel } from '@/seating/model';
import { SeatMapView } from '@/seating/SeatMapView';
import { Empty, Failed, Header, Heart, IconButton, Section } from '@/ui/bits';
import { BottomBar } from '@/ui/BottomBar';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { priceLine } from '@/ui/EventCard';
import { EventRail } from '@/ui/EventRail';
import { Field } from '@/ui/Field';
import { Icon, type IconName } from '@/ui/Icon';
import { Container, useLayout } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { Sheet } from '@/ui/Sheet';
import { PosterArt, priceBlock, SaleTag } from '@/ui/SiteCard';
import { Text } from '@/ui/Text';
import { colors, fonts, shadow, space } from '@/ui/theme';

const SITE = 'https://eventsli.com';

/**
 * The event — the mockup's fifth frame at the top (the photo, the name and
 * the heart, the date and the place, About with Read More, the gallery
 * strip, Select Tickets), and under it everything else a buyer wants before
 * paying, each part shown only when the organizer filled it in:
 *
 *   a countdown · the ticket prices · the seat map · the lineup · extras ·
 *   getting there · the organizer · sponsors · good to know · similar events
 *
 * The photo drifts slower than the page as it scrolls (parallax; off with
 * Reduce Motion). The card that was tapped is drawn at once while the full
 * event loads (EventCard.openEvent), and the seat map starts downloading
 * here so the next screen opens ready.
 */
export default function EventScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const insets = useSafeAreaInsets();
  const token = useToken();
  const { isSaved, flip } = useSaved();
  const { tablet, width } = useLayout();
  const qc = useQueryClient();
  const [more, setMore] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);

  const q = useQuery({
    queryKey: ['event', slug],
    queryFn: () => eventBySlug(slug, token),
    enabled: Boolean(slug),
    staleTime: 60_000,
    placeholderData: () => qc.getQueryData<EventCardType>(['event-card', slug]) as EventDetail | undefined,
  });
  const preview = q.isPlaceholderData;
  const e = q.data;
  const reserved = Boolean(e && !preview && e.admissionType !== 'general' && e.purchasable && !e.isPast && !e.comingSoon);
  const map = useQuery({ queryKey: ['seat-map', slug], queryFn: () => seatMap(slug, token), enabled: reserved, staleTime: 30_000 });
  const model = useMemo(() => (map.data ? buildModel(map.data) : null), [map.data]);
  const similar = useQuery({
    queryKey: ['events', 'similar', e?.category ?? null],
    enabled: Boolean(e?.category && !preview),
    queryFn: () => listEvents({ category: e!.category!, limit: 11 }, token).then((r) => r.data),
  });

  // Remember it for Home's "Recently Viewed" once the real event is here.
  useEffect(() => { if (e && !preview) useRecent.getState().add(e); }, [e, preview]);
  // A free listing replaced by its ticketed event (2026-12-05): open that one.
  const movedTo = q.error instanceof ApiError && q.error.code === 'EVENT_MOVED' ? String(q.error.meta?.slug ?? '') : '';
  useEffect(() => { if (movedTo) router.replace(`/event/${movedTo}`); }, [movedTo]);

  const heroH = tablet ? 400 : 330;
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((ev) => { scrollY.set(ev.contentOffset.y); });

  if (q.isLoading) {
    return (
      <View style={styles.root}>
        <Skeleton height={heroH} round={0} />
        <Container style={{ gap: space.md, paddingTop: space.xl }}>
          <Skeleton height={28} width="75%" />
          <Skeleton height={16} width="45%" />
          <Skeleton height={44} style={{ marginTop: space.md }} />
        </Container>
        <Header transparent />
      </View>
    );
  }
  if (q.isError || !e) {
    const code = q.error instanceof ApiError ? q.error.code : null;
    return (
      <View style={styles.root}>
        <Header />
        {code === 'EVENT_MOVED' ? (
          <Empty icon="ticket" title="This event now sells tickets" body="It moved to a new page." action="Open it"
            onAction={() => { if (movedTo) router.replace(`/event/${movedTo}`); }} />
        ) : code === 'EVENT_NOT_FOUND' ? (
          <Empty icon="calendar" title="This event is not available" body="It may have ended, or been taken down by its organizer." action="Explore events" onAction={() => router.replace('/(tabs)/explore')} />
        ) : code === 'EVENT_PRIVATE' ? (
          <Empty icon="lock" title="A private event" body="Its organizer has it behind a password. Open the invitation to unlock it." action="Open invitation"
            onAction={() => { void WebBrowser.openBrowserAsync(`${SITE}/e/${slug}`); }} />
        ) : (
          <Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} />
        )}
      </View>
    );
  }

  const blocker = preview ? null : whyNot(e);
  const next = () => {
    haptic.commit();
    if (e.admissionType === 'general') router.push({ pathname: '/event/[slug]/tickets', params: { slug: e.slug } });
    else router.push({ pathname: '/event/[slug]/seats', params: { slug: e.slug } });
  };
  const share = () => { void Share.share({ message: `${e.title} — ${SITE}/e/${e.slug}`, url: `${SITE}/e/${e.slug}` }); };
  const tiers = (e.tiers ?? []).filter((t) => !t.hidden);
  const photos = (e.gallery ?? []).filter((m) => m.kind !== 'video' && m.url);
  const cost = priceLine(e);
  const about = splitAbout(e.description);
  const fullAddress = e.venueAddressFull || e.venueAddress || [e.city].filter(Boolean).join('');
  const address = placeLine(e.venue, fullAddress);
  // The page carries ticket types, not the listing's from-price: the lowest on sale.
  const lowest = tiers.filter((t) => t.onSale && !t.soldOut).reduce<number | null>((m, t) => (m === null || t.priceCents < m ? t.priceCents : m), null);
  const fromPrice = priceBlock({ ...e, fromPriceCents: e.fromPriceCents ?? lowest });
  const others = (similar.data ?? []).filter((x) => x.id !== e.id).slice(0, 10);
  // The flyer on the stage: about two thirds of the screen, never a whole screen.
  const posterW = Math.round(Math.min(width * (tablet ? 0.4 : 0.64), 340));
  const bookLabel = e.admissionType === 'general' ? 'Get tickets' : 'Choose seats';

  return (
    <View style={styles.root}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: 120 + insets.bottom }} showsVerticalScrollIndicator={false}>
        {/* ── THE STAGE (2026-12-03, owner: "looks plain"): the flyer, smaller,
            floating over a blurred and darkened copy of itself that melts into
            the page — the name and the price now reach the first screen. ── */}
        <View style={[styles.stage, { paddingTop: insets.top + 60 }]}>
          <Cover uri={e.coverUrl ?? null} title={e.title} blurred size={160} style={styles.stageBack} />
          <LinearGradient colors={['rgba(17,16,24,0.65)', 'rgba(17,16,24,0.35)', colors.bg]} locations={[0, 0.62, 1]} style={StyleSheet.absoluteFill} />
          <View style={[styles.posterShadow, { width: posterW }]}>
            <PosterArt uri={e.coverUrl} blurred={e.blurredCover} size={posterW} style={styles.poster}>
              {!e.isPrivate ? <View style={styles.posterHeart}><Heart saved={isSaved(e.id)} onPress={() => flip(e.id)} size={36} /></View> : null}
              <SaleTag e={e} style={styles.posterTag} />
            </PosterArt>
          </View>
        </View>

        <View>
          <Container style={tablet ? [styles.body, styles.bodyTablet] : styles.body}>
            {/* The name, then the three facts a buyer looks for — when, where,
                who — each with its own tinted icon (2026-12-02, "UX-UI very
                terrible": the old grey panels said "Event starts at …"). */}
            <Animated.View entering={FadeInDown.duration(300)} style={{ gap: space.lg }}>
              <View style={{ gap: 6 }}>
                {e.categoryLabel ? <Text variant="overline" color={colors.accent}>{e.categoryLabel.toUpperCase()}</Text> : null}
                <Text style={tablet ? styles.titleBig : styles.title} accessibilityRole="header">{e.title}</Text>
                {about.tagline ? <Text variant="body" color={colors.muted} style={styles.tagline}>{about.tagline}</Text> : null}
              </View>

              <View style={styles.facts}>
                <WhenFact e={e} />
                {e.venue || fullAddress ? (
                  <Fact icon="pin" title={e.venue || fullAddress} sub={e.venue && address && !sameText(address, e.venue) ? address : undefined}
                    onPress={() => openMaps(e)} hint="Opens the venue in Maps" />
                ) : null}
                {e.organizer ? (
                  <Fact
                    icon="user"
                    logo={e.organizerProfile?.logoUrl}
                    initials={initialsOf(e.organizer.name)}
                    title={e.organizer.name}
                    sub={e.organizerProfile ? 'Organizer · see all their events' : 'Organizer'}
                    onPress={e.organizerProfile ? () => router.push({ pathname: '/organizer/[slug]', params: { slug: e.organizerProfile!.slug } }) : undefined}
                  />
                ) : null}
                {cost === 'Listing' ? <Fact icon="ticket" title="Tickets are sold by the organizer" /> : null}
              </View>

            </Animated.View>

            {preview ? (
              <View style={{ gap: space.sm }}>
                <Skeleton height={14} />
                <Skeleton height={14} width="80%" />
              </View>
            ) : about.body || photos.length || e.schedule?.length ? (
              <Block title="About">
                {about.body ? (
                  <View style={{ gap: space.xs }}>
                    <Text variant="body" color={colors.text} style={styles.story} numberOfLines={more ? undefined : 5}>{about.body}</Text>
                    {about.body.length > 200 ? (
                      <Pressable accessibilityRole="button" onPress={() => setMore((v) => !v)} hitSlop={8} style={styles.more}>
                        <Text variant="label" weight="semibold" color={colors.accent}>{more ? 'Show less' : 'Read more'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                {photos.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }} style={{ marginTop: space.md }}>
                    {photos.map((m, i) => (
                      <Pressable key={m.id} accessibilityRole="imagebutton" accessibilityLabel={m.caption || `Photo ${i + 1} of ${photos.length}`} onPress={() => setViewer(i)}>
                        <Image source={{ uri: imageUrl(m.url, 180) ?? undefined }} style={styles.thumb} contentFit="cover" transition={150} />
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}
                {/* The running order, inside About rather than a section of its own (2026-12-03). */}
                {e.schedule?.length ? (
                  <View style={styles.lineup}>
                    <Text variant="overline" color={colors.muted}>LINEUP</Text>
                    {e.schedule.map((s) => (
                      <View key={s.id} style={styles.slot}>
                        <View style={styles.slotDot} />
                        <Text variant="small" weight="bold" color={colors.accent} style={styles.slotTime}>{s.startsAt ? eventTime(s.startsAt, e.timezone) : '—'}</Text>
                        <View style={{ flex: 1 }}>
                          <Text variant="label" weight="semibold">{s.title}</Text>
                          {s.description || s.location ? <Text variant="small" color={colors.muted} numberOfLines={2}>{[s.location, s.description].filter(Boolean).join(' · ')}</Text> : null}
                        </View>
                      </View>
                    ))}
                  </View>
                ) : null}
              </Block>
            ) : null}

            {/* Ticket types as tickets: the name, what it includes, the price
                big; a tap starts booking. Extras sit under them, where they
                are bought (2026-12-03, owner: "booking not clear"). */}
            {tiers.length ? (
              <Block title="Tickets" action={!blocker && !e.comingSoon ? bookLabel : undefined} onAction={!blocker && !e.comingSoon ? next : undefined}>
                <View style={{ gap: space.sm }}>
                  {tiers.map((t) => <TierCard key={t.id} t={t} currency={e.currency} onPress={!blocker && !e.comingSoon ? next : undefined} />)}
                </View>
                {e.addons?.length ? (
                  <View style={styles.addons}>
                    <Text variant="overline" color={colors.muted}>ADD AT CHECKOUT</Text>
                    <View style={styles.addonRow}>
                      {e.addons.map((a) => (
                        <View key={a.id} style={styles.addonChip}>
                          {a.imageUrl ? <Image source={{ uri: imageUrl(a.imageUrl, 40) ?? undefined }} style={styles.addonThumb} contentFit="cover" />
                            : <Icon name="sparkle" size={14} color={colors.accent} />}
                          <Text variant="small" weight="semibold">{a.name}</Text>
                          <Text variant="small" color={colors.muted}>{price(a.priceCents, e.currency)}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
              </Block>
            ) : null}

            {reserved ? (
              <Block title="Seating Map">
                <Pressable accessibilityRole="button" accessibilityLabel="Open the seating map" onPress={next} style={styles.mapCard}>
                  {model ? <SeatMapView model={model} currency={e.currency ?? 'USD'} interactive={false} style={styles.mapPreview} />
                    : <Skeleton height={200} round={16} />}
                </Pressable>
              </Block>
            ) : null}

            <Venue e={e} />

            <KnowBefore e={e} />

            {/* The small print and the sponsors, together at the end (2026-12-03: fewer sections). */}
            {e.policies?.length || e.sponsors?.length ? (
              <Block title="Good to Know">
                {e.policies?.length ? (
                  <View style={styles.card}>
                    {e.policies.map((p, i) => <Policy key={p.id} title={p.title} body={p.body} last={i === e.policies!.length - 1} />)}
                  </View>
                ) : null}
                {e.sponsors?.length ? (
                  <View style={{ gap: space.sm, marginTop: e.policies?.length ? space.lg : 0 }}>
                    <Text variant="overline" color={colors.muted}>WITH THANKS TO</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
                      {e.sponsors.map((sp) => (
                        <Pressable key={sp.id} disabled={!sp.linkUrl} onPress={() => sp.linkUrl && WebBrowser.openBrowserAsync(sp.linkUrl)} style={styles.sponsor}
                          accessibilityRole={sp.linkUrl ? 'link' : 'image'} accessibilityLabel={sp.linkUrl ? `${sp.name}, sponsor website` : `${sp.name}, sponsor`}>
                          {sp.logoUrl ? <Image source={{ uri: imageUrl(sp.logoUrl, 120) ?? undefined }} style={styles.sponsorLogo} contentFit="contain" />
                            : <Text variant="small" weight="bold" align="center" numberOfLines={2}>{sp.name}</Text>}
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}
              </Block>
            ) : null}
          </Container>

          <EventRail title="Similar Events" events={others} loading={similar.isLoading && Boolean(e.category)} isSaved={isSaved} flip={flip} />

          {/* The content rule (2026-12-04): a quiet link, last on the page. */}
          {!preview ? (
            <Pressable onPress={() => setReportOpen(true)} accessibilityRole="button" hitSlop={12} style={styles.reportLink}>
              <Text variant="small" color={colors.muted} style={{ textDecorationLine: 'underline' }}>Report this event</Text>
            </Pressable>
          ) : null}
        </View>
      </Animated.ScrollView>

      {/* Over the stage: back and share as glass buttons. */}
      <Header transparent right={<IconButton icon="share" label="Share event" size={22} variant="glass" onPress={share} />} />

      <BottomBar>
        {preview ? <Skeleton height={52} round={14} />
          : e.comingSoon ? <Button label="Notify Me" icon="bell" onPress={() => setNotifyOpen(true)} />
            : blocker ? <View style={styles.blocker}><Text variant="small" weight="semibold" color={colors.muted} align="center">{blocker}</Text></View>
              // As the website: FROM and the price on the left, the coral pill on the right.
              : (
                <View style={styles.barRow}>
                  {fromPrice ? (
                    <View>
                      <Text style={styles.fromLabel}>{fromPrice.label.toUpperCase()}</Text>
                      <Text style={styles.fromValue}>{fromPrice.value}</Text>
                    </View>
                  ) : null}
                  <Button label={e.admissionType === 'general' ? 'Get your tickets' : 'Choose your seats'} iconRight="arrow" onPress={next} style={styles.pill} />
                </View>
              )}
      </BottomBar>

      <Gallery photos={photos} index={viewer} onClose={() => setViewer(null)} />
      <NotifySheet visible={notifyOpen} onClose={() => setNotifyOpen(false)} slug={e.slug} title={e.title} />
      <ReportSheet visible={reportOpen} onClose={() => setReportOpen(false)} slug={e.slug} title={e.title} />
    </View>
  );
}

/**
 * One of the facts under the title: a tinted square with the icon (or the
 * organizer's logo / initials), a bold line and a quiet one, and a chevron
 * when it opens something.
 */
function Fact({ icon, title, sub, onPress, hint, logo, initials }: {
  icon: IconName; title: string; sub?: string; onPress?: () => void; hint?: string; logo?: string | null; initials?: string;
}) {
  const body = (
    <View style={styles.fact}>
      {logo ? <Image source={{ uri: imageUrl(logo, 44) ?? undefined }} style={styles.factIcon} contentFit="cover" />
        : initials ? <View style={[styles.factIcon, styles.factInitials]}><Text variant="small" weight="bold" color={colors.text}>{initials}</Text></View>
          : <View style={styles.factIcon}><Icon name={icon} size={20} color={colors.accent} strokeWidth={2} /></View>}
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" weight="semibold">{title}</Text>
        {sub ? <Text variant="small" color={colors.muted}>{sub}</Text> : null}
      </View>
      {onPress ? <Icon name="chevronRight" size={18} color={colors.subtle} /> : null}
    </View>
  );
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityHint={hint} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>{body}</Pressable>
    : body;
}

/** "Sawa Entertainment" → "SE". */
function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

/** The address adds nothing when it is the venue's name again ("3312 Peachtree Industrial Blvd"). */
function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** "3312 Peachtree Industrial Blvd, Duluth" under a venue of the same street: just ", Duluth"'s part. */
function placeLine(venue: string | null | undefined, address: string): string {
  if (venue && address.toLowerCase().startsWith(venue.toLowerCase())) return address.slice(venue.length).replace(/^[\s,·-]+/, '');
  return address;
}

function whyNot(e: EventDetail): string | null {
  if (e.isPast) return 'This event has ended.';
  // A listing (dashboard or posted from the app, 2026-12-05): nothing is sold, here or
  // necessarily anywhere — the website's words (EventPurchasePanel).
  if (e.displayOnly) return 'Listed for information. No tickets are sold here.';
  if (e.availability?.soldOut) return 'Sold out';
  if (!e.purchasable) return 'Tickets are not sold in the app for this event.';
  return null;
}

/** A titled section of the page, appearing as it scrolls into the app. */
/**
 * "Know Before You Go" (2026-12-04, Live Guide): the organizer's own answers
 * from the dashboard's Event day guide — doors, dress code, family seating,
 * age, parking, bags — and their tips, so a person can decide before buying.
 * Ticket holders get the same, with their plan, on the Event Day page.
 * Nothing shows when the organizer has said nothing.
 */
function KnowBefore({ e }: { e: EventDetail }) {
  const g = e.dayGuide;
  if (!g || g.empty) return null;
  const lines = factLines(g.facts, 'en');
  const dress = pickText(g.dressCode, 'en');
  const doors = g.doorsOpenAt ? clock(g.doorsOpenAt, e.timezone, 'en') : null;
  const tips = g.tips.map((t) => pickTip(t, 'en')).filter((t): t is string => Boolean(t));
  const rows: { key: string; icon: IconName; text: string; warn?: boolean }[] = [
    ...(doors ? [{ key: 'doors', icon: 'clock' as IconName, text: `Doors open at ${doors}` }] : []),
    ...(dress ? [{ key: 'dress', icon: 'sparkle' as IconName, text: `Dress code: ${dress}` }] : []),
    ...lines,
  ];
  if (!rows.length && !tips.length) return null;
  return (
    <Block title="Know Before You Go">
      {rows.length ? (
        <View style={styles.knowGrid}>
          {rows.map((r) => (
            <View key={r.key} style={styles.knowRow}>
              <View style={[styles.knowIcon, r.warn && styles.knowIconWarn]}>
                <Icon name={r.icon} size={16} color={r.warn ? colors.warning : colors.text} strokeWidth={2} />
              </View>
              <Text variant="small" weight="semibold" style={{ flex: 1 }}>{r.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {tips.length ? (
        <View style={[styles.tipsCard, rows.length ? { marginTop: space.md } : null]}>
          <Text variant="overline" color={colors.muted}>FROM THE ORGANIZER</Text>
          {tips.map((t, i) => (
            <View key={i} style={styles.tipRow}>
              <Text variant="small" weight="bold" color={colors.accent} style={styles.tipNum}>{i + 1}</Text>
              <Text variant="small" style={{ flex: 1 }}>{t}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Block>
  );
}

function Block({ title, action, onAction, children }: { title: string; action?: string; onAction?: () => void; children: ReactNode }) {
  return (
    <Animated.View entering={FadeInDown.duration(300)}>
      <Section title={title} action={action} onAction={onAction} />
      {children}
    </Animated.View>
  );
}

/**
 * The date fact: "Friday, Dec 11, 2026" over "9:00 PM – 2:00 AM · In 7 days".
 * The separate countdown strip and the dark "Tickets from" box went
 * (2026-12-04, owner: too crowded) — the bottom bar already says the price
 * and the way in.
 */
function WhenFact({ e }: { e: EventDetail }) {
  const now = useNow(60_000);
  const start = Date.parse(e.startsAt);
  const end = e.endsAt ? Date.parse(e.endsAt) : start + 4 * 3_600_000;
  const days = daysUntil(e.startsAt, e.timezone, now);
  const soon = e.isPast || e.comingSoon ? ''
    : now >= start && now < end ? 'Happening now'
      : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days > 1 ? `In ${days} days` : '';
  return <Fact icon="calendar" title={eventLongDay(e.startsAt, e.timezone)} sub={[eventHours(e.startsAt, e.endsAt, e.timezone), soon].filter(Boolean).join(' · ')} />;
}

/**
 * One ticket type, drawn as a ticket: a coral edge, the name and what it
 * includes, a tear line, and the price big on the stub. A tap starts booking;
 * sold out and ended types are dimmed and say so.
 */
function TierCard({ t, currency, onPress }: { t: Tier; currency: string | undefined; onPress?: () => void }) {
  const off = t.soldOut || t.salesEnded || !t.onSale;
  const note = t.soldOut ? 'Sold out' : t.notYetOnSale ? 'Not on sale yet' : t.salesEnded ? 'Sales ended'
    : t.remaining !== null && t.remaining <= 10 ? `Only ${t.remaining} left` : null;
  const body = (
    <View style={[styles.tierCard, off && { opacity: 0.55 }]}>
      <View style={[styles.tierEdge, off && { backgroundColor: colors.borderStrong }]} />
      <View style={styles.tierMain}>
        <Text variant="label" weight="semibold" numberOfLines={2}>{t.name}</Text>
        {t.description ? <Text variant="caption" color={colors.muted} numberOfLines={2}>{t.description}</Text> : null}
        {note ? (
          <View style={[styles.tierNote, t.soldOut ? { backgroundColor: colors.coral50 } : null]}>
            <Text variant="caption" weight="semibold" color={t.soldOut ? colors.accent : colors.warning}>{note}</Text>
          </View>
        ) : null}
      </View>
      {/* The price on one line beside the name, a small chevron after it —
          the stacked price-over-arrow made every row a different shape
          (2026-12-04, owner: UX "very terrible"). */}
      <View style={styles.tierStub}>
        <Text style={[styles.tierPrice, off && { color: colors.subtle }]} numberOfLines={1}>{price(t.priceCents, currency)}</Text>
        {!off && onPress ? <Icon name="chevronRight" size={16} color={colors.subtle} /> : null}
      </View>
    </View>
  );
  return onPress && !off ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t.name}, ${price(t.priceCents, currency)}${note ? `, ${note}` : ''}. Book`}
      onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.8 }}>{body}</Pressable>
  ) : body;
}

function openMaps(e: EventDetail) {
  const where = [e.venue, e.venueAddressFull || e.venueAddress || e.city].filter(Boolean).join(', ');
  const label = encodeURIComponent([e.venue, e.city].filter(Boolean).join(', '));
  const url = e.venueLocation
    ? Platform.select({
      ios: `maps:0,0?q=${label}&ll=${e.venueLocation.lat},${e.venueLocation.lng}`,
      android: `geo:${e.venueLocation.lat},${e.venueLocation.lng}?q=${e.venueLocation.lat},${e.venueLocation.lng}(${label})`,
      default: `https://www.google.com/maps/search/?api=1&query=${e.venueLocation.lat},${e.venueLocation.lng}`,
    })
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}`;
  void Linking.openURL(url as string);
}

/** "Getting there": a drawn street map with the pin, the address, Directions and Share. */
function Venue({ e }: { e: EventDetail }) {
  const address = e.venueAddressFull || e.venueAddress || [e.city, e.country].filter(Boolean).join(', ');
  if (!e.venue && !address) return null;
  return (
    <Block title="Getting There">
      {/* One compact card (2026-12-03): the drawn street map as its banner,
          the address and how to find the door, Directions beside it. */}
      <View style={styles.venueCard}>
        <Pressable accessibilityRole="button" accessibilityLabel="Open the venue in Maps" onPress={() => openMaps(e)} style={styles.venueArt}>
          {[0, 1, 2, 3].map((i) => <View key={`h${i}`} style={[styles.street, { top: 14 + i * 28 }]} />)}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <View key={`v${i}`} style={[styles.avenue, { left: 24 + i * 62 }]} />)}
          <View style={styles.park} />
          <View style={[styles.pin, shadow.raised]}><Icon name="pin" size={20} color={colors.white} strokeWidth={2.2} /></View>
        </Pressable>
        <View style={styles.venueBody}>
          <View style={{ flex: 1, gap: 2 }}>
            {e.venue ? <Text variant="label" weight="semibold">{e.venue}</Text> : null}
            {address ? <Text variant="small" color={colors.muted}>{address}</Text> : null}
          </View>
          <Button label="Directions" icon="map" size="sm" variant="soft" onPress={() => openMaps(e)} />
        </View>
        {e.venueDirections ? (
          <View style={styles.venueTip}>
            <Icon name="info" size={16} color={colors.muted} />
            <Text variant="small" color={colors.muted} style={{ flex: 1 }}>{e.venueDirections}</Text>
          </View>
        ) : null}
      </View>
    </Block>
  );
}

function Policy({ title, body, last }: { title: string; body: string; last: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)} style={[styles.policy, !last && styles.hair]}>
      <View style={styles.policyHead}>
        <Text variant="label" weight="semibold" style={{ flex: 1 }}>{title}</Text>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} color={colors.subtle} />
      </View>
      {open ? <Text variant="small" color={colors.muted}>{body}</Text> : null}
    </Pressable>
  );
}

/** The gallery, full screen, swiped through. */
function Gallery({ photos, index, onClose }: { photos: NonNullable<EventDetail['gallery']>; index: number | null; onClose: () => void }) {
  const { width, height } = useLayout();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={index !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.viewer}>
        {index !== null ? (
          <FlatList
            horizontal
            pagingEnabled
            data={photos}
            initialScrollIndex={index}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            keyExtractor={(m) => m.id}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item }) => (
              <View style={{ width, height, justifyContent: 'center' }}>
                <Image source={{ uri: imageUrl(item.url, width) ?? undefined }} style={{ width, height: height * 0.75 }} contentFit="contain" />
                {item.caption ? <Text variant="small" color={colors.white} align="center" style={{ padding: space.lg }}>{item.caption}</Text> : null}
              </View>
            )}
          />
        ) : null}
        <View style={[styles.viewerClose, { top: insets.top + space.sm }]}>
          <IconButton icon="close" label="Close photos" variant="glass" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

function NotifySheet({ visible, onClose, slug, title }: { visible: boolean; onClose: () => void; slug: string; title: string }) {
  const token = useToken();
  const accountEmail = useSession((s) => s.account?.user.email ?? '');
  const [email, setEmail] = useState(accountEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const close = () => { onClose(); setDone(false); };

  async function submit() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter a valid email address.'); return; }
    setBusy(true);
    setError(null);
    try {
      await notifyWhenOnSale(slug, email.trim(), token);
      haptic.success();
      setDone(true);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={close} title={done ? 'You are on the list' : 'Notify Me'} subtitle={title}
      footer={done ? <Button label="Done" onPress={close} /> : <Button label="Notify Me" busy={busy} onPress={() => { void submit(); }} />}>
      {done ? (
        <Text variant="body" color={colors.muted}>We will email {email.trim()} once, the moment tickets go on sale.</Text>
      ) : (
        <>
          <Text variant="body" color={colors.muted}>Tickets are not on sale yet. We will send one email when they are.</Text>
          <Field label="Email" icon="mail" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" error={error} />
        </>
      )}
    </Sheet>
  );
}

/**
 * "Report this event" (the content rule, 2026-12-04): Eventsli carries no
 * events built around alcohol, gambling, adult content or drugs. The report
 * reaches Admin › Content rule; the organizer is never told who sent it.
 */
const REPORT_REASONS: [ReportReason, string][] = [
  ['alcohol', 'It’s built around alcohol'],
  ['gambling', 'It’s about gambling or betting'],
  ['adult', 'It has sexual or adult content'],
  ['drugs', 'It involves drugs'],
  ['other', 'Something else breaks the guidelines'],
];

function ReportSheet({ visible, onClose, slug, title }: { visible: boolean; onClose: () => void; slug: string; title: string }) {
  const token = useToken();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const close = () => { onClose(); setDone(false); setReason(null); setDetails(''); setError(null); };

  async function submit() {
    if (!reason) { setError('Choose what the problem is.'); return; }
    setBusy(true);
    setError(null);
    try {
      await reportEvent(slug, reason, details.trim() || null, token);
      haptic.success();
      setDone(true);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={close} title={done ? 'Thanks for telling us' : 'Report this event'} subtitle={title}
      footer={done ? <Button label="Done" onPress={close} /> : <Button label="Send report" busy={busy} disabled={!reason} onPress={() => { void submit(); }} />}>
      {done ? (
        <Text variant="body" color={colors.muted}>Our team will look at this event against the Eventsli content guidelines. The organizer won’t be told who reported it.</Text>
      ) : (
        <>
          <Text variant="body" color={colors.muted}>Eventsli doesn’t allow events built around alcohol, gambling, adult content or drugs. What’s wrong with this one?</Text>
          <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
            {REPORT_REASONS.map(([value, label]) => {
              const on = reason === value;
              return (
                <Pressable key={value} onPress={() => { setReason(value); setError(null); }} accessibilityRole="radio" accessibilityState={{ checked: on }}
                  style={[styles.reportOption, on && styles.reportOptionOn]}>
                  <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
                  <Text variant="body" style={{ flex: 1 }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Field label="Anything else we should know? (optional)" value={details} onChangeText={setDetails} multiline maxLength={1000} error={error} />
        </>
      )}
    </Sheet>
  );
}

const hairline = StyleSheet.hairlineWidth * 2;
const styles = StyleSheet.create({
  reportLink: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md, marginTop: space.md },
  reportOption: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.md, borderRadius: 12, borderWidth: hairline, borderColor: colors.border },
  reportOptionOn: { borderColor: colors.accent, backgroundColor: colors.wash },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  root: { flex: 1, backgroundColor: colors.bg },
  // The stage: a blurred copy of the flyer behind it, melting into the page.
  stage: { alignItems: 'center', paddingBottom: space.lg, overflow: 'hidden' },
  stageBack: { position: 'absolute', top: -40, left: -40, right: -40, bottom: 0, borderRadius: 0 },
  posterShadow: { borderRadius: 20, shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: 14 }, elevation: 12 },
  poster: { width: '100%', aspectRatio: 4 / 5, borderRadius: 20 },
  posterHeart: { position: 'absolute', right: 12, top: 12 },
  posterTag: { position: 'absolute', left: 12, bottom: 12 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.5, color: colors.text },
  titleBig: { fontFamily: fonts.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.8, color: colors.text },
  tagline: { lineHeight: 22 },
  story: { fontSize: 16, lineHeight: 25 },
  facts: { gap: space.md },
  fact: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  factIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  factInitials: { backgroundColor: colors.bgSunken },
  knowGrid: { gap: space.sm },
  knowRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  knowIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgSunken },
  knowIconWarn: { backgroundColor: colors.warningSoft },
  tipsCard: { gap: space.sm, padding: space.lg, borderRadius: 18, backgroundColor: colors.sun100 },
  tipRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  tipNum: { minWidth: 16 },
  card: { paddingHorizontal: space.lg, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  // The booking strip under the facts: night-dark, the price big, a yellow way in.
  buy: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: 20, backgroundColor: colors.night },
  buyPrice: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, letterSpacing: -0.5, color: colors.white },
  buyGo: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, minHeight: 46, borderRadius: 999, backgroundColor: colors.highlight },
  // A ticket type as a ticket.
  tierCard: { flexDirection: 'row', alignItems: 'stretch', minHeight: 60, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, overflow: 'hidden' },
  tierEdge: { width: 4, backgroundColor: colors.accent },
  tierMain: { flex: 1, gap: 2, justifyContent: 'center', paddingVertical: space.md, paddingHorizontal: space.md },
  tierNote: { alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.sun100 },
  tierTear: { width: 0, borderLeftWidth: 1.5, borderStyle: 'dashed', borderColor: colors.border, marginVertical: space.sm },
  tierStub: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: space.md, paddingLeft: space.sm },
  tierPrice: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2, color: colors.text },
  addons: { gap: space.sm, marginTop: space.lg },
  addonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  addonChip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  addonThumb: { width: 22, height: 22, borderRadius: 6 },
  lineup: { gap: space.xs, marginTop: space.lg },
  slotDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, marginTop: 7 },
  venueCard: { borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, overflow: 'hidden' },
  venueBody: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  venueTip: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg, marginTop: -space.xs },
  fromLabel: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 1, color: colors.accent },
  fromValue: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.text },
  pill: { flex: 1, borderRadius: 999 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  sheet: { marginTop: -24, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.bg },
  // The same rhythm as Home: 32 between sections.
  body: { paddingTop: space.xl, gap: space.xxl },
  bodyTablet: { maxWidth: 760 },
  countdown: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.lg, borderRadius: 16, backgroundColor: colors.bgSunken },
  cells: { flexDirection: 'row', gap: space.md },
  cell: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  live: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'flex-start', paddingHorizontal: space.md, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.coral50 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  more: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', minHeight: 44 },
  thumb: { width: 104, height: 78, borderRadius: 12 },
  hair: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  mapCard: { borderRadius: 16, overflow: 'hidden', borderWidth: hairline, borderColor: colors.border },
  mapPreview: { height: 200, borderRadius: 0 },
  slot: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: space.sm },
  slotTime: { width: 72 },
  venueArt: { height: 120, backgroundColor: '#eef0ea', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  street: { position: 'absolute', left: 0, right: 0, height: 6, backgroundColor: '#ffffff' },
  avenue: { position: 'absolute', top: 0, bottom: 0, width: 8, backgroundColor: '#ffffff' },
  park: { position: 'absolute', left: 40, top: 54, width: 80, height: 46, borderRadius: 8, backgroundColor: '#d4e8cf' },
  pin: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: colors.white },
  sponsor: { width: 110, height: 64, borderRadius: 12, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center', padding: space.sm },
  sponsorLogo: { width: 90, height: 44 },
  policy: { gap: space.sm, paddingVertical: space.md },
  policyHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  blocker: { minHeight: 52, borderRadius: 14, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  rateRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -space.xs },
  viewer: { flex: 1, backgroundColor: '#000000' },
  viewerClose: { position: 'absolute', right: space.lg },
});
