import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, G, LinearGradient as SvgGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { messageFor } from '@/api/client';
import { categories, notifications, sponsors, trending } from '@/api/endpoints';
import type { EventCard } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { upcomingQuery, usePrefer } from '@/hooks/useCategoryCovers';
import { useNearMe } from '@/hooks/useNearMe';
import { useTonight } from '@/hooks/useTonight';
import { useSaved } from '@/hooks/useSaved';
import { isUpcoming, useTickets } from '@/hooks/useTickets';
import { NO_FILTERS, toParams, type Filters } from '@/lib/filters';
import { eventDate } from '@/lib/format';
import { categoriesWithEvents } from '@/lib/home';
import { imageUrl } from '@/lib/images';
import { distanceText } from '@/lib/location';
import { registerForPush } from '@/lib/push';
import { asCard, useRecent } from '@/lib/recent';
import { Empty, Failed, Section } from '@/ui/bits';
import { categoryLook } from '@/ui/categoryLook';
import { openEvent } from '@/ui/EventCard';
import { WhyLine } from '@/ui/WhyLine';
import { trackClick, trackImpressions } from '@/lib/discoveryTrack';
import { EventRail } from '@/ui/EventRail';
import { FilterSheet } from '@/ui/FilterSheet';
import { Icon } from '@/ui/Icon';
import { Container, useLayout } from '@/ui/layout';
import { MARK_FRAME, MARK_INITIAL } from '@/ui/brandPaths';
import { Logo, Mark } from '@/ui/Logo';
import { NextEventPass } from '@/ui/NextEventPass';
import { Pressy, Skeleton } from '@/ui/motion';
import { SiteCard } from '@/ui/SiteCard';
import { SponsorStrip } from '@/ui/SponsorStrip';
import { TonightBand } from '@/ui/TonightBand';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

/** "Good afternoon" by the phone's clock. */
function greeting(hour: number): string {
  if (hour < 5 || hour >= 18) return 'Good evening';
  if (hour < 12) return 'Good morning';
  return 'Good afternoon';
}

const NAVY = '#141a3c';
const NAVY_DEEP = '#0d1230';

/**
 * Home — THE OWNER'S OWN DESIGN (2026-11-28, a screenshot sent after "looks
 * like a website"). An app's home, not a web page:
 *
 *   the logo and the round bell, over a soft yellow "E" and a city skyline
 *   "Good afternoon," and the person's name, with a wave
 *   a round search pill and a round filter button
 *   the navy hero slider: the words on the left (a kicker, the name in big
 *     capitals, the date, the venue, a yellow Get Tickets), the artwork on
 *     the right, "1 / 3" in the corner, yellow dots under it
 *   "Explore Categories" behind a yellow bar: pastel tiles, an icon each
 *   the pink "near you" card with its City button
 *   "Never Miss an Event!" — turning on notifications
 *
 * Under that, the events themselves (the site's cards, two across, four to a
 * page with a swipe to the next — owner, 2026-12-02), what was looked at
 * recently, and Eventsli's own sponsors (SponsorStrip, owner 2026-12-02).
 */
export default function Home() {
  const insets = useSafeAreaInsets();
  const token = useToken();
  const user = useSession((s) => s.account?.user);
  const city = useSession((s) => s.city);
  // The soonest event this person holds a ticket for (not cancelled), for the pass.
  const tickets = useTickets();
  const nextOrder = useMemo(() => (tickets.data ?? [])
    .filter((o) => isUpcoming(o) && o.event && !o.event.cancelled && o.tickets.some((t) => !t.transferredAway))
    .sort((a, b) => Date.parse(a.event!.startsAt) - Date.parse(b.event!.startsAt))[0] ?? null, [tickets.data]);
  const { isSaved, flip } = useSaved();
  const { inner, gutter, tablet } = useLayout();
  const recent = useRecent((s) => s.items);
  useEffect(() => { void useRecent.getState().load(); }, []);
  const nearMe = useNearMe();
  // Tonight near you (2026-12-04): the chosen city, else the phone's position if already allowed.
  const tonightFeed = useTonight(nearMe);

  const where = city?.city;
  const hot = useQuery({ queryKey: ['trending'], queryFn: trending });
  const cats = useQuery({ queryKey: ['categories'], queryFn: categories, staleTime: 3_600_000 });
  const partners = useQuery({ queryKey: ['sponsors'], queryFn: sponsors, staleTime: 3_600_000 });
  const prefer = usePrefer();
  const upcoming = useQuery(upcomingQuery(where, token, prefer));
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => notifications(token as string, 1).then((r) => Number(r.meta?.unread ?? 0)),
    enabled: Boolean(token),
    staleTime: 30_000,
  });

  const all = useMemo(() => (upcoming.data ?? []).filter((e) => !e.isPast), [upcoming.data]);
  const vip = (hot.data?.events ?? []).filter((e) => !e.isPast).slice(0, 5);
  const shownCats = categoriesWithEvents(cats.data ?? [], all);
  const cols = tablet ? 3 : 2;
  // POPULAR EVENTS IS A SLIDER (owner, 2026-12-02: "only 4 events then
  // slider"): two rows of cards to a page — 4 on a phone, 6 on a tablet — and
  // a swipe to the next page, dots under it like the hero's.
  const perPage = cols * 2;
  const popular = all.slice(0, perPage * 4);
  const cardW = Math.floor((inner - space.md * (cols - 1)) / cols);
  // Discovery engagement (2026-12-05): what Popular showed and what was opened.
  const trackCtx = useMemo(() => ({ ...(prefer ? { prefer } : {}), ...(where ? { nearCity: where } : {}) }), [prefer, where]);
  useEffect(() => { if (popular.length) trackImpressions('app_home', 'recommended', trackCtx, popular); }, [popular, trackCtx]);
  const openPopular = (e: EventCard, position: number) => trackClick('app_home', 'recommended', trackCtx, e, position);
  // Four and a bit across, so the row shows it scrolls.
  const tileW = Math.floor((inner - space.md * 4) / 4.4);
  const name = user?.fullName?.trim() || user?.email?.split('@')[0] || '';

  const refresh = () => { void hot.refetch(); void upcoming.refetch(); void cats.refetch(); void partners.refetch(); void tonightFeed.refetch(); };
  const toExplore = (params?: Record<string, string>) => router.push({ pathname: '/(tabs)/explore', params });
  // The filter button: the website's filters in a sheet (owner, 2026-12-02);
  // "Show events" opens Explore with them. `n` makes the same choice twice
  // still a new one.
  const [filtering, setFiltering] = useState(false);
  const showFiltered = (f: Filters) => {
    setFiltering(false);
    toExplore({ filters: JSON.stringify({ ...toParams(f), n: Date.now() }) });
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top, paddingBottom: space.xxl * 2 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl tintColor={colors.accent} refreshing={hot.isRefetching || upcoming.isRefetching} onRefresh={refresh} />}
      >
        {/* The soft yellow "E" and skyline behind the top. */}
        <TopArt top={insets.top} />

        <Container style={styles.top}>
          <View style={styles.topRow}>
            <Logo height={34} />
            <Pressable accessibilityRole="button" accessibilityLabel={unread.data ? `Notifications, ${unread.data} unread` : 'Notifications'}
              onPress={() => router.push(token ? '/notifications' : '/sign-in')} style={styles.bell} hitSlop={6}>
              <Icon name="bell" size={24} color={colors.text} strokeWidth={1.9} />
              {unread.data || !token ? <View style={styles.bellDot} /> : null}
            </Pressable>
          </View>

          {/* Quieter than before (2026-12-02, "UX-UI very terrible"): a small
              greeting over one bold line, instead of two big lines. */}
          <Animated.View entering={FadeInDown.duration(320)} style={styles.hello}>
            <Text style={styles.helloLine} numberOfLines={1}>{greeting(new Date().getHours())}{name ? `, ${name}` : ''} 👋</Text>
            <Text style={styles.helloName} accessibilityRole="header">Find your next event</Text>
          </Animated.View>

          <View style={styles.searchRow}>
            <Pressable accessibilityRole="search" accessibilityLabel="Search events" onPress={() => toExplore({ focus: String(Date.now()) })} style={styles.search}>
              <Icon name="search" size={22} color={colors.text} strokeWidth={1.9} />
              <Text variant="body" color={colors.placeholder} style={{ fontSize: 16 }}>Search events...</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Filters" onPress={() => setFiltering(true)} style={styles.filter}>
              <Icon name="sliders" size={22} color={colors.text} strokeWidth={1.9} />
            </Pressable>
          </View>
        </Container>

        {/* ── The hero slider ── */}
        {hot.isLoading ? (
          <Container style={{ marginTop: space.xl }}><Skeleton height={Math.round(inner * 0.56)} round={26} /></Container>
        ) : vip.length ? (
          <Hero events={vip} width={inner} gutter={gutter} />
        ) : null}

        {/* ── Your next event: signed in with a ticket coming up, the pass
            to it — one tap to the QR (2026-12-02). ── */}
        {nextOrder ? <Container style={styles.section}><NextEventPass order={nextOrder} /></Container> : null}

        {/* ── Tonight near you (2026-12-04, Live Guide plan §5): what's on now,
            tonight and tomorrow, each with its booking button. ── */}
        <TonightBand feed={tonightFeed.data} loading={tonightFeed.isLoading} city={where} gutter={gutter}
          width={Math.min(190, Math.floor((inner - space.md * 2) / 2.3))} />

        {/* ── Explore Categories ── */}
        {shownCats.length ? (
          <View style={styles.section}>
            <Container><Heading title="Explore Categories" action="See all" onAction={() => toExplore()} /></Container>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.cats, { paddingHorizontal: gutter }]}>
              {shownCats.map((c, i) => {
                const look = categoryLook(c.slug, i);
                return (
                  <Pressy key={c.slug} accessibilityRole="button" accessibilityLabel={c.label} onPress={() => toExplore({ category: c.slug })} scale={0.94} style={{ width: tileW, gap: 8 }}>
                    <View style={[styles.catBox, { height: Math.round(tileW * 0.78), backgroundColor: look.bg }]}>
                      <Icon name={look.icon} size={30} color={look.ink} strokeWidth={2} />
                    </View>
                    {/* Two lines rather than "Holidays ..." / "Ladies Ni..." cut short. */}
                    <Text variant="caption" weight="semibold" align="center" numberOfLines={2}>{c.label}</Text>
                  </Pressy>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {/* ── The events, straight after the categories: what people came for
            comes before any request of ours (2026-12-02). ── */}
        <Container style={styles.section}>
          <Heading title={where ? `Popular in ${where}` : 'Popular Events'} action="See all" onAction={() => toExplore()} />
          {upcoming.isError ? (
            <Failed message={messageFor(upcoming.error)} onRetry={() => { void upcoming.refetch(); }} />
          ) : upcoming.isLoading ? (
            <View style={styles.grid}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} width={cardW} height={cardW + 120} round={18} />)}</View>
          ) : popular.length ? null : (
            <Empty icon="calendar" title={where ? `Nothing on in ${where} yet` : 'Nothing on yet'} body="Try another city." action="Change city" onAction={() => router.push('/city')} />
          )}
        </Container>
        {!upcoming.isError && !upcoming.isLoading && popular.length ? (
          <PopularPages events={popular} perPage={perPage} width={inner} gutter={gutter} cardW={cardW} isSaved={isSaved} flip={flip} onOpen={openPopular} />
        ) : null}

        {/* ── Near you ── */}
        <NearYou nearMe={nearMe} isSaved={isSaved} flip={flip} />

        {/* ── Never Miss an Event — for people NOT signed in only, where it
            leads to sign-in (owner, 2026-12-02: not wanted once signed in;
            they get the Your next event pass above instead). ── */}
        {!token ? (
          <Container style={styles.sectionTight}>
            <Pressy accessibilityRole="button" accessibilityLabel="Never miss an event. Turn on notifications." scale={0.98} style={styles.promo}
              onPress={() => {
                if (!token) { router.push('/sign-in'); return; }
                void registerForPush(token).then((t) => { if (!t) void Linking.openSettings(); });
              }}>
              <View style={styles.promoArt}>
                <View style={{ transform: [{ rotate: '-12deg' }] }}><Mark size={36} /></View>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="label" weight="bold">Never miss an event</Text>
                <Text variant="caption" color={colors.muted} numberOfLines={2}>New events and offers, as they happen</Text>
              </View>
              <View style={styles.promoGo}><Icon name="chevronRight" size={18} color={colors.onHighlight} strokeWidth={2.6} /></View>
            </Pressy>
          </Container>
        ) : null}

        <EventRail title="Recently Viewed" events={recent.length >= 2 ? recent.map(asCard) : []} isSaved={isSaved} flip={flip} width={190}
          action="Clear" onAction={() => useRecent.getState().clear()} />

        {/* ── Our Sponsors: Eventsli's own, as at the foot of the website's homepage.
            Nothing until an admin publishes one; a failed load just leaves it out. ── */}
        {partners.data?.length ? (
          <View style={styles.section}>
            <Container><Heading title="Our Sponsors" /></Container>
            <SponsorStrip sponsors={partners.data} gutter={gutter} />
          </View>
        ) : null}
      </ScrollView>

      <FilterSheet visible={filtering} initial={NO_FILTERS} onClose={() => setFiltering(false)} onApply={showFiltered} />
    </View>
  );
}

/** "▌Explore Categories           See all →" — the app's one section heading (ui/bits Section). */
function Heading({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return <Section title={title} action={action} onAction={onAction} />;
}

/** The navy slider: the words left, the artwork right, "1 / 3", yellow dots. */
function Hero({ events, width, gutter }: { events: EventCard[]; width: number; gutter: number }) {
  const [page, setPage] = useState(0);
  const step = width + gutter;
  return (
    <View style={{ marginTop: space.xl }}>
      <FlatList
        horizontal
        data={events}
        keyExtractor={(e) => e.id}
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        contentContainerStyle={{ paddingHorizontal: gutter, gap: gutter }}
        onMomentumScrollEnd={(ev) => setPage(Math.min(events.length - 1, Math.max(0, Math.round(ev.nativeEvent.contentOffset.x / step))))}
        renderItem={({ item, index }) => <HeroCard event={item} width={width} index={index} count={events.length} />}
      />
      {events.length > 1 ? (
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {events.map((e, i) => <View key={e.id} style={[styles.dotOff, i === page && styles.dotOn]} />)}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Popular Events, a page at a time: each page is the two-across grid of the
 * site's cards, `perPage` of them, and a swipe moves a whole page. Dots under
 * it say which page, as under the hero. One page: no swipe, no dots.
 */
function PopularPages({ events, perPage, width, gutter, cardW, isSaved, flip, onOpen }: {
  events: EventCard[]; perPage: number; width: number; gutter: number; cardW: number;
  isSaved: (id: string) => boolean; flip: (id: string) => void;
  onOpen: (e: EventCard, position: number) => void;
}) {
  const [page, setPage] = useState(0);
  const pages = useMemo(() => {
    const out: EventCard[][] = [];
    for (let i = 0; i < events.length; i += perPage) out.push(events.slice(i, i + perPage));
    return out;
  }, [events, perPage]);
  const step = width + gutter;
  return (
    <View>
      <FlatList
        horizontal
        data={pages}
        keyExtractor={(p) => p[0].id}
        scrollEnabled={pages.length > 1}
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        contentContainerStyle={{ paddingHorizontal: gutter, gap: gutter }}
        onMomentumScrollEnd={(ev) => setPage(Math.min(pages.length - 1, Math.max(0, Math.round(ev.nativeEvent.contentOffset.x / step))))}
        renderItem={({ item, index }) => (
          <View style={[styles.grid, { width }]}>
            {item.map((e, i) => (
              <View key={e.id} style={{ width: cardW, gap: 4 }}>
                <SiteCard event={e} width={cardW} saved={isSaved(e.id)} onHeart={() => flip(e.id)}
                  onPress={() => { onOpen(e, index * perPage + i); openEvent(e); }} />
                {/* Why it is recommended (2026-12-05). */}
                <WhyLine reasons={e.recommended?.reasons} />
              </View>
            ))}
          </View>
        )}
      />
      {pages.length > 1 ? (
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {pages.map((p, i) => <View key={p[0].id} style={[styles.dotOff, i === page && styles.dotOn]} />)}
        </View>
      ) : null}
    </View>
  );
}

function HeroCard({ event: e, width, index, count }: { event: EventCard; width: number; index: number; count: number }) {
  const height = Math.round(width * 0.56);
  const art = imageUrl(e.coverUrl, Math.round(width * 0.6));
  const kicker = (e.categoryLabel || e.organizer?.name || '').toUpperCase();
  const buy = !e.displayOnly && e.fromPriceCents !== null && e.fromPriceCents !== undefined;
  return (
    <Pressy accessibilityRole="button" accessibilityLabel={`${e.title}, ${eventDate(e.startsAt, e.timezone)}`} onPress={() => openEvent(e)} scale={0.98}
      style={[styles.hero, { width, height }]}>
      <LinearGradient colors={[NAVY, NAVY_DEEP]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {art && !e.blurredCover ? (
        <View style={styles.heroArt}>
          <Image source={{ uri: art }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top center" transition={200} />
          <LinearGradient colors={[NAVY, 'rgba(20,26,60,0.55)', 'rgba(20,26,60,0)']} locations={[0, 0.35, 0.7]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
        </View>
      ) : null}
      {/* The brand's yellow sweep across the artwork, as drawn. */}
      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Path d={`M${width * 0.78} ${height + 6} C ${width * 0.92} ${height * 0.8}, ${width * 0.98} ${height * 0.62}, ${width + 6} ${height * 0.48}`} stroke={colors.highlight} strokeWidth={5} strokeLinecap="round" fill="none" opacity={0.9} />
      </Svg>
      {/* No "1 / 5" in the corner: the dots under the slider already say it. */}
      <View style={styles.heroText} accessibilityLabel={count > 1 ? `${index + 1} of ${count}` : undefined}>
        {kicker ? <Text style={styles.heroKicker} numberOfLines={1}>{kicker}</Text> : null}
        <Text style={styles.heroTitle} numberOfLines={2}>{e.title}</Text>
        <View style={styles.heroLine}>
          <Icon name="calendar" size={16} color={colors.white} strokeWidth={2} />
          <Text style={styles.heroMeta} numberOfLines={1}>{eventDate(e.startsAt, e.timezone)}</Text>
        </View>
        {e.venue || e.city ? (
          <View style={styles.heroLine}>
            <Icon name="pin" size={16} color={colors.white} strokeWidth={2} />
            <Text style={styles.heroMeta} numberOfLines={1}>{e.venue || e.city}</Text>
          </View>
        ) : null}
        <View style={styles.heroCta}>
          <Text style={styles.heroCtaText}>{buy ? 'Get Tickets' : 'View Event'}</Text>
          <Icon name="arrow" size={16} color={colors.onHighlight} strokeWidth={2.4} />
        </View>
      </View>
    </Pressy>
  );
}

/**
 * The pink "near you" card: asking, refused, or nothing in range — with the
 * City button. Once location is on and there are events, a row of them.
 *
 * Location is a choice, never a toll: the card's ✕ ("Not now") hides it for
 * good — remembered on the phone — and Home works the same without it (the
 * city picker is in Settings › Location). Owner, 2026-12-02: "he obligates
 * me to turn on the location, I can not say no".
 */
function NearYou({ nearMe, isSaved, flip }: { nearMe: ReturnType<typeof useNearMe>; isSaved: (id: string) => boolean; flip: (id: string) => void }) {
  const { status, busy, enable, near } = nearMe;
  const hidden = useSession((s) => s.nearHidden);
  if (status === 'checking') return null;
  const answer = near.data;
  if (status === 'granted' && answer?.events.length) {
    return <EventRail title="Near You" header={answer.nearest ? `Around ${answer.nearest.city}` : undefined} events={answer.events} isSaved={isSaved} flip={flip} width={190} distanceOf={(e) => distanceText(e.distanceKm)} />;
  }
  if (hidden) return null;
  const [title, body, action, onPress, icon] = status === 'ask'
    ? ['Events near you', 'See what is on around you. Optional.', busy ? 'Finding…' : 'Turn on', () => { void enable(); }, 'locate' as const]
    : status === 'denied'
      ? ['Location is off', 'That is fine — pick a city instead.', 'City', () => router.push('/city'), 'pin' as const]
      : status === 'off'
        ? ['Location is off', 'Your phone’s location is off. Pick a city instead.', 'City', () => router.push('/city'), 'pin' as const]
        : ['Nothing near you yet', `No events within ${answer?.radiusKm ?? 100} km right now.`, 'City', () => router.push('/city'), 'pin' as const];
  // The words get the full width; the two answers sit side by side under
  // them — "Not now" a real button, not a small ✕ (2026-12-02: the old row
  // squeezed the text into four lines beside the button).
  return (
    <Container style={styles.section}>
      <View style={styles.near}>
        <Skyline color={colors.coral200} style={styles.nearSkyline} />
        <View style={styles.nearHead}>
          <View style={styles.nearIcon}><Icon name="locate" size={22} color={colors.accent} strokeWidth={2.2} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="label" weight="bold">{title}</Text>
            <Text variant="small" color={colors.muted}>{body}</Text>
          </View>
        </View>
        <View style={styles.nearActions}>
          <Pressable accessibilityRole="button" onPress={onPress} disabled={busy} style={styles.nearBtn}>
            <Icon name={icon} size={16} color={colors.white} fill={icon === 'pin' ? colors.white : undefined} strokeWidth={2} />
            <Text variant="label" weight="semibold" color={colors.white}>{action}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Not now. Hide this card."
            onPress={() => { void useSession.getState().setNearHidden(true); }}
            style={styles.nearLater}
          >
            <Text variant="label" weight="semibold" color={colors.muted}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </Container>
  );
}

/**
 * The top-right decoration of the owner's design: a warm yellow glow, the
 * logo's "E" big and soft in it, and a gold skyline along its foot — all one
 * drawing that fades into the white page ABOVE the search bar. (The first
 * try was a pale block with hard edges running behind the search, 2026-11-28:
 * "very terrible".)
 */
function TopArt({ top }: { top: number }) {
  const { width } = useLayout();
  const H = top + 200;
  const W = width;
  // The logo mark, 190 tall, its right side running off the screen.
  const markH = 190;
  const scale = markH / 141;
  const mx = W - 119 * scale * 0.78;
  const my = top - 6;
  return (
    <View style={[styles.topArt, { height: H }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={W} height={H}>
        <Defs>
          <RadialGradient id="glow" cx={W * 0.86} cy={top + 40} rx={W * 0.62} ry={170} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.sun200} stopOpacity="0.95" />
            <Stop offset="0.55" stopColor={colors.sun100} stopOpacity="0.6" />
            <Stop offset="1" stopColor={colors.white} stopOpacity="0" />
          </RadialGradient>
          <SvgGradient id="eFrame" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.sun300} stopOpacity="0.35" />
            <Stop offset="1" stopColor={colors.sun200} stopOpacity="0.08" />
          </SvgGradient>
          <SvgGradient id="eLetter" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.sun400} stopOpacity="0.3" />
            <Stop offset="1" stopColor={colors.sun300} stopOpacity="0.08" />
          </SvgGradient>
          <SvgGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.white} stopOpacity="0" />
            <Stop offset="1" stopColor={colors.white} stopOpacity="1" />
          </SvgGradient>
        </Defs>
        <Rect x={0} y={0} width={W} height={H} fill="url(#glow)" />
        <G transform={`translate(${mx} ${my}) scale(${scale}) translate(0 121)`}>
          <Path d={MARK_FRAME} fill="url(#eFrame)" />
          <Path d={MARK_INITIAL} fill="url(#eLetter)" />
        </G>
        <G transform={`translate(${W * 0.6} ${top + 104}) scale(${(W * 0.4) / 200})`}>
          <Path d={SKYLINE} fill={colors.sun300} opacity={0.2} />
        </G>
        {/* Melt everything into the page before the search bar. */}
        <Rect x={0} y={H - 70} width={W} height={70} fill="url(#fade)" />
      </Svg>
    </View>
  );
}

const SKYLINE = 'M0 60V44h8v-6h6v6h6V30h10v14h6V36h8v-8h4v8h6v24ZM58 60V22h4V12h2v10h4v38ZM72 60V34h10v-6h8v6h6v26ZM100 60V40h6V26h10v14h6V18h2l4-12 4 12h2v42ZM136 60V30h12v-8h6v8h8v30ZM166 60V38h6V14h2l3-10 3 10h2v24h6v6h12v16Z';

function Skyline({ color, style }: { color: string; style?: object }) {
  return (
    <Svg viewBox="0 0 200 60" preserveAspectRatio="xMaxYMax meet" style={style}>
      <Path
        fill={color}
        d="M0 60V44h8v-6h6v6h6V30h10v14h6V36h8v-8h4v8h6v24ZM58 60V22h4V12h2v10h4v38ZM72 60V34h10v-6h8v6h6v26ZM100 60V40h6V26h10v14h6V18h2l4-12 4 12h2v42ZM136 60V30h12v-8h6v8h8v30ZM166 60V38h6V14h2l3-10 3 10h2v24h6v6h12v16Z"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  topArt: { position: 'absolute', top: 0, left: 0, right: 0 },

  top: { paddingTop: space.md, gap: space.lg },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bell: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', shadowColor: '#111018', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  bellDot: { position: 'absolute', top: 10, right: 11, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.coral500, borderWidth: 1.5, borderColor: colors.white },
  hello: { marginTop: space.xs, gap: 2 },
  helloLine: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 22, color: colors.muted },
  helloName: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, color: colors.text, letterSpacing: -0.6 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.lg, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: '#f7f7fa' },
  filter: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f7f7fa', borderWidth: 1, borderColor: colors.border },

  // One rhythm down the page: 32 between sections, 16 for a small card.
  section: { marginTop: space.xxl },
  sectionTight: { marginTop: space.lg },

  hero: { borderRadius: 24, overflow: 'hidden', backgroundColor: NAVY },
  heroArt: { position: 'absolute', top: 0, bottom: 0, right: 0, width: '58%' },
  heroText: { flex: 1, width: '60%', justifyContent: 'center', paddingLeft: 20, paddingVertical: 16, gap: 6 },
  heroKicker: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 1, color: colors.highlight },
  heroTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, color: colors.white, letterSpacing: -0.4, marginBottom: 2 },
  heroLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroMeta: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 19, color: 'rgba(255,255,255,0.9)' },
  heroCta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginTop: 8, paddingHorizontal: 16, minHeight: 40, borderRadius: 999, backgroundColor: colors.highlight },
  heroCtaText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.onHighlight },
  dots: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, marginTop: space.md },
  dotOff: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#dcdce3' },
  dotOn: { width: 20, backgroundColor: colors.highlight },

  cats: { gap: space.md },
  catBox: { borderRadius: 18, alignItems: 'center', justifyContent: 'center' },

  near: { gap: space.md, padding: space.lg, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.coral50 },
  nearHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  nearSkyline: { position: 'absolute', right: 0, bottom: 0, width: 150, height: 40, opacity: 0.45 },
  nearIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  nearActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: 44 + space.md },
  nearBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, minHeight: 44, borderRadius: 999, backgroundColor: colors.accent },
  nearLater: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },

  promo: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, paddingRight: space.lg, borderRadius: 20, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  promoArt: { width: 48, height: 48, borderRadius: 14, backgroundColor: colors.sun100, alignItems: 'center', justifyContent: 'center' },
  promoGo: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
});
