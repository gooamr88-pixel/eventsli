import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Pressable, ScrollView, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import { categories, eventsNear, listEvents } from '@/api/endpoints';
import type { EventCard } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { upcomingQuery, usePrefer } from '@/hooks/useCategoryCovers';
import { useNearMe } from '@/hooks/useNearMe';
import { useSaved } from '@/hooks/useSaved';
import { countryName } from '@/lib/format';
import { dateLabel, eventQueryFor, filterCount, fromParams, type Filters } from '@/lib/filters';
import { distanceText, positionIfAllowed } from '@/lib/location';
import { Chip, Empty, Failed, IconButton, ScreenTitle, Section } from '@/ui/bits';
import { categoryLook } from '@/ui/categoryLook';
import { EventPoster, EventRow } from '@/ui/EventCard';
import { WhyLine } from '@/ui/WhyLine';
import { trackClick, trackImpressions } from '@/lib/discoveryTrack';
import { EventRail } from '@/ui/EventRail';
import { FilterSheet } from '@/ui/FilterSheet';
import { Icon } from '@/ui/Icon';
import { Container, useLayout } from '@/ui/layout';
import { Pressy, RowSkeleton, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';
import { inputColors, inputText } from '@/ui/inputLook';

const PAGE = 20;

/**
 * Explore — the mockup's fourth frame: "Explore" with a search icon, the
 * chips (All, Near me, then the categories), and big photo tiles, two across. Choosing
 * a chip or a tile, searching, or Near me shows the matching events as rows.
 *
 * Search waits for a pause in typing (350 ms), so a word is one request.
 *
 * FILTERS (owner, 2026-12-02): the sliders button opens the website's filters
 * (FilterSheet — name, venue, city or address, country, date, category,
 * tickets on sale). Home's filter button opens the same sheet and sends its
 * choice here as `?filters=` (JSON, with a nonce so the same choice twice
 * still applies). The name is the search box's text and the category is the
 * chip's, so every way of setting them agrees; the rest are `extra`.
 */
type Extra = Pick<Filters, 'venue' | 'place' | 'country' | 'when' | 'onSale'>;
const NO_EXTRA: Extra = { venue: '', place: '', country: null, when: null, onSale: false };

export default function Explore() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ category?: string; focus?: string; near?: string; filters?: string }>();
  const token = useToken();
  const city = useSession((s) => s.city);
  const { isSaved, flip } = useSaved();
  const { columns, columnWidth, gutter, tablet } = useLayout();
  const input = useRef<TextInputInstance>(null);

  const [category, setCategory] = useState<string | null>(params.category ?? null);
  const [searching, setSearching] = useState(Boolean(params.focus));
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const [nearNote, setNearNote] = useState<string | null>(null);
  // The whole list of events, no filter. 'All' used to mean the category
  // tiles, so once Near me was on there was no way to every event (owner,
  // 2026-12-04: 'you can't go back to the full list').
  const [everything, setEverything] = useState(false);
  // The city chosen on Home / Settings narrowed this list WITHOUT saying so —
  // the owner's iPhone showed one event under "All" (2026-12-04, "why appear
  // only this"). Now the city is written under the chips with a one-tap
  // "Everywhere", and "All" means every event, everywhere.
  const [anywhere, setAnywhere] = useState(false);
  const [extra, setExtra] = useState<Extra>(NO_EXTRA);
  const [sheet, setSheet] = useState(false);

  /** Everything the filter sheet set, at once (from the sheet, or from Home). */
  const applyFilters = (f: Filters) => {
    const name = f.name.trim();
    setText(name);
    setQ(name);
    setSearching(Boolean(name));
    setCategory(f.category);
    setExtra({ venue: f.venue.trim(), place: f.place.trim(), country: f.country, when: f.when, onSale: f.onSale });
    setNear(null);
    setNearNote(null);
  };

  // Home opens this tab with ?category=, ?focus=, ?near= or ?filters=; followed when they CHANGE.
  const [seen, setSeen] = useState<{ category?: string; focus?: string; near?: string; filters?: string }>({ category: params.category, focus: params.focus });
  if (params.category !== seen.category || params.focus !== seen.focus || params.near !== seen.near || params.filters !== seen.filters) {
    setSeen({ category: params.category, focus: params.focus, near: params.near, filters: params.filters });
    if (params.category && params.category !== seen.category) { setCategory(params.category); setNear(null); }
    if (params.focus && params.focus !== seen.focus) setSearching(true);
    if (params.filters && params.filters !== seen.filters) {
      try { applyFilters(fromParams(JSON.parse(params.filters))); } catch { /* a malformed link: ignored */ }
    }
  }
  // "See all" on Home's Near You: the nearby list straight away (location is
  // already allowed there, so this asks nothing).
  useEffect(() => {
    if (!params.near) return;
    void positionIfAllowed().then((p) => { if (p) { setCategory(null); setText(''); setNear(p); } });
  }, [params.near]);
  useEffect(() => { if (searching) setTimeout(() => input.current?.focus(), 50); }, [searching, params.focus]);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  const cats = useQuery({ queryKey: ['categories'], queryFn: categories, staleTime: 3_600_000 });
  // Which categories have something on, and how much (Home's own list of the
  // next 30 events, already cached): those come first with a count; the rest
  // sit under "More categories" — twenty identical dark tiles, most of them
  // empty, were the whole screen before (2026-12-02).
  const prefer = usePrefer();
  const upcoming = useQuery(upcomingQuery(city?.city, token, prefer));
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of upcoming.data ?? []) if (!e.isPast && e.category) m.set(e.category, (m.get(e.category) ?? 0) + 1);
    return m;
  }, [upcoming.data]);
  const allCats = cats.data ?? [];
  const liveCats = allCats.filter((c) => counts.get(c.slug)).sort((a, b) => (counts.get(b.slug) ?? 0) - (counts.get(a.slug) ?? 0));
  const quietCats = allCats.filter((c) => !counts.get(c.slug));
  const extraOn = Boolean(extra.venue || extra.place || extra.country || extra.when || extra.onSale);
  const browsing = Boolean(category || q || extraOn || everything);
  const current: Filters = { name: text, category, ...extra };
  const applied = filterCount({ ...current, name: q });
  const homeCity = anywhere ? null : city?.city ?? null;
  // A place or country chosen in the filters wins over the city (eventQueryFor).
  const cityShown = Boolean(city && !extra.place && !extra.country);

  const list = useInfiniteQuery({
    queryKey: ['events', 'explore', category, q, homeCity, extra, prefer ?? null],
    enabled: browsing && !near,
    initialPageParam: 1,
    // The same rule as the sheet's live count (eventQueryFor), so "Show 12
    // events" opens these 12.
    queryFn: ({ pageParam }) => listEvents({ ...eventQueryFor({ ...current, name: q }, homeCity), sort: 'recommended', prefer, page: pageParam, limit: PAGE }, token),
    getNextPageParam: (last) => (last.pagination && last.pagination.page < last.pagination.totalPages ? last.pagination.page + 1 : undefined),
  });
  const nearby = useQuery({ queryKey: ['events', 'near', near?.lat, near?.lng], enabled: Boolean(near), queryFn: () => eventsNear(near!.lat, near!.lng) });

  // NEAR YOU is its own section now, not a filter chip (owner, 2026-12-04:
  // "add it as a separated section without filters … when you click it there
  // is an option to go back to all events"). Its "See all" opens the nearby
  // list, which starts with "‹ All events".
  const nearMe = useNearMe();
  const openNear = () => { if (nearMe.pos) { setCategory(null); setText(''); setNearNote(null); setNear(nearMe.pos); } };

  const events: EventCard[] = useMemo(() => (near ? nearby.data?.events ?? [] : (list.data?.pages ?? []).flatMap((p) => p.data)), [near, nearby.data, list.data]);
  // Discovery engagement (2026-12-05): the browsing list is in recommended order.
  const trackCtx = useMemo(() => ({ ...(prefer ? { prefer } : {}), ...(homeCity ? { nearCity: homeCity } : {}) }), [prefer, homeCity]);
  const tracking = browsing && !near;
  useEffect(() => { if (tracking && events.length) trackImpressions('app_explore', 'recommended', trackCtx, events); }, [tracking, events, trackCtx]);
  const opened = (e: EventCard, position: number) => { if (tracking) trackClick('app_explore', 'recommended', trackCtx, e, position); };
  const active = near ? nearby : list;
  const n = tablet ? Math.max(2, columns(240, space.lg)) : 1;
  const cellW = columnWidth(n, space.lg);
  // Three across on a phone, more on a tablet — small enough to see them all.
  const tileCols = Math.max(3, columns(120, space.md));
  const tileW = columnWidth(tileCols, space.md);
  const clear = () => { setCategory(null); setText(''); setNear(null); setExtra(NO_EXTRA); setEverything(false); setAnywhere(false); };
  const showAll = () => { setNear(null); setCategory(null); setNearNote(null); setEverything(true); setAnywhere(true); };

  // Android's back button steps back inside Explore first: Near me → all
  // events → the categories; only then does it leave the tab.
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (near) { showAll(); return true; }
      if (browsing) { clear(); setSearching(false); return true; }
      return false;
    });
    return () => sub.remove();
  }, [near, browsing]));
  // "This weekend · Canada · Venue “Golden Tree”" under the chips.
  const extraWords = [
    extra.when ? dateLabel(extra.when) : '',
    extra.place,
    extra.country ? countryName(extra.country) : '',
    extra.venue ? `Venue “${extra.venue}”` : '',
    extra.onSale ? 'Tickets on sale' : '',
  ].filter(Boolean).join(' · ');

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <Container>
        <ScreenTitle
          title="Explore"
          right={(
            <View style={styles.headActions}>
              <View>
                <IconButton icon="sliders" size={22} label={applied ? `Filters, ${applied} on` : 'Filters'} onPress={() => setSheet(true)} />
                {applied ? <View style={styles.badge} pointerEvents="none"><Text variant="caption" weight="bold" color={colors.onAccent}>{applied}</Text></View> : null}
              </View>
              <IconButton icon={searching ? 'close' : 'search'} size={24} label={searching ? 'Close search' : 'Search'} onPress={() => { if (searching) { setText(''); setSearching(false); } else setSearching(true); }} />
            </View>
          )}
        />
        {searching ? (
          <Animated.View entering={FadeIn.duration(160)} style={styles.search}>
            <Icon name="search" size={20} color={colors.muted} />
            <TextInput {...inputColors}
              ref={input}
              value={text}
              onChangeText={(v) => { setText(v); setNear(null); }}
              placeholder="Search events, venues, artists"
              placeholderTextColor={colors.placeholder}
              style={[styles.input, inputText]}
              returnKeyType="search"
              accessibilityLabel="Search events"
              autoCorrect={false}
              maxFontSizeMultiplier={1.4}
            />
          </Animated.View>
        ) : null}
      </Container>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chips, { paddingHorizontal: gutter }]} style={{ flexGrow: 0, flexShrink: 0 }}>
        {/* All, then the categories. Near you is a section of its own below. */}
        <Chip label="All" active={!near && !category} onPress={showAll} />
        {(cats.data ?? []).map((c) => (
          <Chip key={c.slug} label={c.label} active={!near && category === c.slug} onPress={() => { setNear(null); setCategory(c.slug); }} />
        ))}
      </ScrollView>
      {near ? (
        <Container>
          <View style={styles.nearBar}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to all events" onPress={showAll} hitSlop={10} style={({ pressed }) => [styles.allBtn, pressed && { opacity: 0.7 }]}>
              <Icon name="chevronLeft" size={16} color={colors.white} strokeWidth={2.4} />
              <Text variant="small" weight="semibold" color={colors.white}>All events</Text>
            </Pressable>
            <Text variant="small" weight="semibold" align="right" style={{ flex: 1 }} numberOfLines={1}>
              {nearby.data ? `${nearby.data.events.length} ${nearby.data.events.length === 1 ? 'event' : 'events'} near you` : 'Events near you'}
            </Text>
            <Icon name="locate" size={18} color={colors.accent} />
          </View>
        </Container>
      ) : null}
      {browsing && !near && cityShown && city ? (
        <Container style={styles.applied}>
          <Icon name="pin" size={16} color={colors.muted} />
          <Text variant="small" color={colors.muted} numberOfLines={1} style={{ flex: 1 }}>
            {anywhere ? 'Showing events everywhere' : `Showing events in ${city.city}`}
          </Text>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setAnywhere(!anywhere)}
            accessibilityLabel={anywhere ? `Only events in ${city.city}` : 'Show events everywhere'}
            style={({ pressed }) => [styles.cityBtn, pressed && { opacity: 0.6 }]}>
            <Text variant="small" weight="semibold" color={colors.accent} numberOfLines={1}>{anywhere ? `Only ${city.city}` : 'Everywhere'}</Text>
          </Pressable>
        </Container>
      ) : null}
      {nearNote ? <Container><Text variant="small" color={colors.warning} style={{ marginBottom: space.sm }}>{nearNote}</Text></Container> : null}
      {extraOn && !near ? (
        <Container style={styles.applied}>
          <Text variant="small" color={colors.muted} numberOfLines={2} style={{ flex: 1 }} onPress={() => setSheet(true)}>{extraWords}</Text>
          <Text variant="small" weight="semibold" color={colors.accent} accessibilityRole="button" onPress={() => setExtra(NO_EXTRA)}>Clear</Text>
        </Container>
      ) : null}

      {!browsing && !near ? (
        <ScrollView contentContainerStyle={{ paddingBottom: space.xxl }} showsVerticalScrollIndicator={false}>
          <NearSection nearMe={nearMe} onSeeAll={openNear} isSaved={isSaved} flip={flip} />
          <Container style={{ paddingTop: space.xl }}>
            {cats.isLoading ? (
              <View style={styles.tiles}>{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} width={tileW} height={Math.round(tileW * 0.8)} round={18} />)}</View>
            ) : (
              <>
                {liveCats.length ? (
                  <>
                    <Section title="Happening soon" />
                    <View style={styles.tiles}>
                      {liveCats.map((c) => (
                        <CatTile key={c.slug} slug={c.slug} label={c.label} index={allCats.indexOf(c)} width={tileW} count={counts.get(c.slug) ?? 0} onPress={() => setCategory(c.slug)} />
                      ))}
                    </View>
                  </>
                ) : null}
                {quietCats.length ? (
                  <>
                    <Section title={liveCats.length ? 'More categories' : 'Categories'} style={liveCats.length ? { marginTop: space.xxl } : undefined} />
                    <View style={styles.tiles}>
                      {quietCats.map((c) => (
                        <CatTile key={c.slug} slug={c.slug} label={c.label} index={allCats.indexOf(c)} width={tileW} count={0} onPress={() => setCategory(c.slug)} />
                      ))}
                    </View>
                  </>
                ) : null}
              </>
            )}
          </Container>
        </ScrollView>
      ) : active.isLoading ? (
        <Container>{[0, 1, 2, 3].map((i) => <RowSkeleton key={i} />)}</Container>
      ) : active.isError ? (
        <Failed message={messageFor(active.error)} onRetry={() => { void active.refetch(); }} />
      ) : (
        <FlatList
          key={`cols-${n}`}
          data={events}
          numColumns={n}
          keyExtractor={(e) => e.id}
          contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
          columnWrapperStyle={n > 1 ? { gap: space.lg } : undefined}
          ItemSeparatorComponent={n > 1 ? () => <View style={{ height: space.lg }} /> : undefined}
          renderItem={({ item, index }) => (n > 1 ? (
            <View style={{ width: cellW, gap: 4 }}>
              <EventPoster event={item} saved={isSaved(item.id)} onHeart={() => flip(item.id)} onOpen={() => opened(item, index)} />
              {!near ? <WhyLine reasons={item.recommended?.reasons} /> : null}
            </View>
          ) : (
            <View style={{ gap: 4 }}>
              <EventRow event={item} saved={isSaved(item.id)} onHeart={() => flip(item.id)} onOpen={() => opened(item, index)} distance={near ? distanceText(item.distanceKm) || undefined : undefined} />
              {!near ? <WhyLine reasons={item.recommended?.reasons} /> : null}
            </View>
          ))}
          onEndReachedThreshold={0.5}
          onEndReached={() => { if (!near && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage(); }}
          ListFooterComponent={list.isFetchingNextPage ? <RowSkeleton /> : undefined}
          ListEmptyComponent={
            <Empty
              icon="search"
              title={near ? 'Nothing near you yet' : 'No events found'}
              body={near ? 'Try choosing a city instead.' : extraOn ? 'Nothing matches these filters. Try fewer of them.' : homeCity ? `Nothing matches in ${homeCity}.` : 'Try another word or category.'}
              action={near ? 'Show all events' : extraOn ? 'Clear filters' : homeCity && cityShown ? 'Show everywhere' : 'Show all'}
              onAction={near ? showAll : extraOn ? clear : homeCity && cityShown ? () => setAnywhere(true) : clear}
              secondary={near ? 'Choose a city' : undefined}
              onSecondary={near ? () => router.push('/city') : undefined}
            />
          }
        />
      )}

      <FilterSheet visible={sheet} initial={current} onClose={() => setSheet(false)} onApply={(f) => { applyFilters(f); setSheet(false); }} />
    </View>
  );
}

/**
 * "Near you" at the top of Explore: a row of the nearest events with "See
 * all" — or, without a position, one small card that offers it (location is
 * a choice: nothing is asked until "Turn on" is tapped).
 */
function NearSection({ nearMe, onSeeAll, isSaved, flip }: {
  nearMe: ReturnType<typeof useNearMe>; onSeeAll: () => void; isSaved: (id: string) => boolean; flip: (id: string) => void;
}) {
  const { status, busy, enable, near } = nearMe;
  if (status === 'checking') return null;
  const answer = near.data;
  if (status === 'granted' && (near.isLoading || answer?.events.length)) {
    return (
      <EventRail title="Near you" header={answer?.nearest ? `Around ${answer.nearest.city}` : undefined} events={answer?.events} loading={near.isLoading}
        action="See all" onAction={onSeeAll} isSaved={isSaved} flip={flip} width={170} distanceOf={(e) => distanceText(e.distanceKm)} />
    );
  }
  const [body, label, onPress] = status === 'ask'
    ? ['See what is on around you.', busy ? 'Finding…' : 'Turn on', () => { void enable(); }]
    : status === 'granted'
      ? [`Nothing within ${answer?.radiusKm ?? 100} km right now.`, 'Choose city', () => router.push('/city')]
      : ['Location is off. Choose a city instead.', 'Choose city', () => router.push('/city')];
  return (
    <Container style={{ paddingTop: space.lg }}>
      <View style={styles.nearCard}>
        <View style={styles.nearIcon}><Icon name="locate" size={20} color={colors.accent} strokeWidth={2.2} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label" weight="bold">Events near you</Text>
          <Text variant="small" color={colors.muted}>{body}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={onPress} disabled={busy} style={({ pressed }) => [styles.nearCta, pressed && { opacity: 0.7 }]}>
          <Text variant="small" weight="semibold" color={colors.white}>{label}</Text>
        </Pressable>
      </View>
    </Container>
  );
}

/**
 * A category, as Home draws them: the soft colour square with its picture,
 * the name under it, and how many events are on ("No events yet" dims it).
 */
function CatTile({ slug, label, index, width, count, onPress }: {
  slug: string; label: string; index: number; width: number; count: number; onPress: () => void;
}) {
  const look = categoryLook(slug, index);
  const words = count ? `${count} ${count === 1 ? 'event' : 'events'}` : 'No events yet';
  return (
    <Pressy accessibilityRole="button" accessibilityLabel={`${label}, ${words}`} onPress={onPress} scale={0.95} style={{ width, gap: 6 }}>
      <View style={[styles.catBox, { height: Math.round(width * 0.8), backgroundColor: look.bg }, !count && { opacity: 0.6 }]}>
        <Icon name={look.icon} size={30} color={look.ink} strokeWidth={2} />
      </View>
      <View style={{ gap: 1 }}>
        <Text variant="small" weight="semibold" align="center" numberOfLines={2}>{label}</Text>
        <Text variant="caption" color={count ? colors.accent : colors.muted} align="center">{words}</Text>
      </View>
    </Pressy>
  );
}

const styles = StyleSheet.create({
  catBox: { borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  nearBar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.md, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: 14, backgroundColor: colors.coral50 },
  cityBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.xs },
  nearCard: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 18, backgroundColor: colors.coral50 },
  nearIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  nearCta: { minHeight: 44, paddingHorizontal: space.md, borderRadius: 999, backgroundColor: colors.accent, justifyContent: 'center' },
  allBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.md, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.night, minHeight: 44, justifyContent: 'center' },
  applied: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.sm },
  root: { flex: 1, backgroundColor: colors.bg },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, marginBottom: space.xs, paddingHorizontal: space.lg, borderRadius: 12, backgroundColor: colors.bgSunken },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.text, paddingVertical: space.sm },
  chips: { gap: space.sm, paddingVertical: space.md },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: space.lg },
  list: { paddingBottom: space.xxl, flexGrow: 1 },
});
