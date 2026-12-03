import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import { eventBySlug, hold, seatMap } from '@/api/endpoints';
import type { EventDetail } from '@/api/types';
import { useToken } from '@/auth/session';
import { money } from '@/lib/format';
import { useReservation } from '@/lib/reservation';
import { buildModel, OPEN_SEAT, type MapSeat, type MapTable } from '@/seating/model';
import { PlacesSheet } from '@/seating/PlacesSheet';
import { placesCount, placesPrice, sellsPlaces, setPlaces, tableTitle, type Places } from '@/seating/places';
import { Room3DView } from '@/seating/Room3DView';
import { SeatMapView, SeatStateKey } from '@/seating/SeatMapView';
import { Empty, Failed, Header } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

/**
 * THE SEATING MAP — the mockup's sixth frame: the venue's name in a grey
 * pill, the organizer's own floor plan (pinch, pan, tap a seat; + and −
 * beside it), the ticket types as a legend under it, then "Selected Seats",
 * "2 × VIP … EGP 3,200" and Continue.
 *
 * Tapping a type in the legend picks those seats out and dims the rest; the
 * map itself never moves unless the person moves it (owner, 2026-11-19).
 * A table that can be booked whole is chosen by tapping the table. There is
 * no seat list at all, not even for screen readers (owner, 2026-12-01: the
 * map is enough).
 *
 * OPEN SEATING (2026-11-29): a table the organizer set to open seating is
 * booked by the place. Tapping it, or any of its chairs, opens a sheet that
 * asks how many guests (PlacesSheet); no seat there is chosen or shown, and
 * the places go in the same hold as any numbered seats elsewhere.
 *
 * 3D (owner, 2026-12-01). The header's cube button swaps the 2D map for the
 * venue in 3D and 360° — the website's own, in a web view (Room3DView). It is
 * the same choice: a seat tapped in 3D goes through `onSeat` / `onTable`
 * below, and Selected Seats, the legend and Continue stay as they are. Not on
 * the web build, which has the website itself for that.
 *
 * Continue HOLDS the choice (POST /hold) and opens the checkout.
 */
const CAN_3D = Platform.OS !== 'web';
const PRIVATE_TABLE = 'This table is private. Enter its password on the event’s seat page at eventsli.com to book it.';
export default function Seats() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const token = useToken();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState<string[]>([]);
  const [table, setTable] = useState<string | null>(null);
  const [places, setPlacesState] = useState<Places>([]);
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The event page fetched this a moment ago (prefetch); a copy up to 30 s
  // old is shown at once. A seat taken since is refused by the hold with a
  // clear message, and the map is then refreshed.
  const q = useQuery({ queryKey: ['seat-map', slug], queryFn: () => seatMap(slug, token), staleTime: 30_000 });
  const m = q.data;
  const model = useMemo(() => (m ? buildModel(m) : null), [m]);
  const focusTiers = useMemo(() => (focus ? new Set([focus]) : null), [focus]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);
  // The venue for the row above the map, as drawn (Cairo International
  // Stadium). Usually already here from the event page; fetched if not.
  const ev = useQuery({ queryKey: ['event', slug], queryFn: () => eventBySlug(slug, token), staleTime: 60_000, initialData: () => qc.getQueryData<EventDetail>(['event', slug]) });
  const venue = ev.data?.venue;

  if (q.isLoading) {
    return (
      <View style={styles.root}>
        <Header title="Seating Map" />
        <Container style={{ gap: space.lg, flex: 1, paddingTop: space.sm }}>
          <Skeleton height={44} round={12} />
          <Skeleton height={360} round={16} />
        </Container>
      </View>
    );
  }
  if (q.isError || !m) {
    return <View style={styles.root}><Header title="Seating Map" /><Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} /></View>;
  }
  if (m.event.admissionType === 'general' || !model) {
    return (
      <View style={styles.root}>
        <Header title="Seating Map" />
        <Empty icon="ticket" title="No seats to choose" body="This event sells tickets by type." action="Choose tickets" onAction={() => router.replace({ pathname: '/event/[slug]/tickets', params: { slug } })} />
      </View>
    );
  }

  const data = m;
  const currency = data.event.currency;
  const max = data.event.maxTicketsPerOrder ?? 10;
  const seatById = new Map(data.seats.map((s) => [s.id, s]));
  const chosen = picked.map((id) => seatById.get(id)).filter((s): s is MapSeat => Boolean(s));
  const chosenTable = data.tables.find((t) => t.id === table) ?? null;
  // Open seating: which tables are booked by the place, and what is chosen there.
  const placesIds = new Set(data.tables.filter((t) => sellsPlaces(t, data.event.purchaseMode)).map((t) => t.id));
  const placesAt = new Map(places.map((p) => [p.tableId, p.quantity]));
  const placesCents = places.reduce((sum, p) => sum + (placesPrice(data.seats, p.tableId, p.quantity) ?? 0), 0);
  const total = chosenTable ? chosenTable.priceCents ?? 0 : chosen.reduce((sum, s) => sum + (s.priceCents ?? 0), 0) + placesCents;
  const sheetTable = sheetFor ? data.tables.find((t) => t.id === sheetFor) ?? null : null;
  const colourOf = (tierId: string | null) => (model.byTier && tierId ? model.palette.get(tierId) : null) || model.look?.seat || OPEN_SEAT;

  // "2 × VIP, 1 × Regular" — by ticket type, as the mockup's summary reads.
  const byTier = new Map<string, number>();
  for (const s of chosen) {
    const name = data.tiers.find((t) => t.id === s.tierId)?.name ?? 'Seat';
    byTier.set(name, (byTier.get(name) ?? 0) + 1);
  }
  const placeWords = places.map((p) => {
    const t = data.tables.find((x) => x.id === p.tableId);
    return `${t ? tableTitle(t) : 'Table'} · ${p.quantity} ${p.quantity === 1 ? 'place' : 'places'}`;
  });
  const summary = chosenTable ? `Table ${chosenTable.label} · ${chosenTable.seatCount} seats`
    : [...placeWords, ...[...byTier.entries()].map(([name, n]) => `${n} × ${name}`)].join(', ');
  const nothing = !chosen.length && !chosenTable && !places.length;

  const onSeat = (s: MapSeat) => {
    setError(null);
    if (pickedSet.has(s.id)) { haptic.select(); setPicked((prev) => prev.filter((id) => id !== s.id)); return; }
    if (!s.available && s.reason === 'private') {
      // Private tables are on the map, marked Private (2026-11-24); the password
      // that opens one is entered on the website's seat page.
      haptic.error(); setError(PRIVATE_TABLE); return;
    }
    if (!s.available) { haptic.error(); setError('That seat is taken. Choose another.'); return; }
    if (picked.length + placesCount(places) >= max) { haptic.error(); setError(`Up to ${max} seats per order.`); return; }
    haptic.select();
    setTable(null);
    setPicked((prev) => [...prev, s.id]);
  };

  const onTable = (t: MapTable) => {
    // An open table: how many places, never which seat.
    if (placesIds.has(t.id)) {
      if (t.locked) { haptic.error(); setError(PRIVATE_TABLE); return; }
      setError(null);
      haptic.select();
      setSheetFor(t.id);
      return;
    }
    if (!t.canBookWhole) return;
    setError(null);
    haptic.select();
    setPicked([]);
    setPlacesState([]);
    setTable((cur) => (cur === t.id ? null : t.id));
  };

  // A chair tapped in 3D. On the 2D map a chair of an open table opens its
  // places sheet (hitTest); the 3D room reports the chair, so it is routed
  // the same way here.
  const onSeat3d = (s: MapSeat) => {
    const t = s.tableId ? data.tables.find((x) => x.id === s.tableId) : null;
    if (t && placesIds.has(t.id)) { onTable(t); return; }
    onSeat(s);
  };

  async function next() {
    setBusy(true);
    setError(null);
    try {
      const h = await hold(slug, chosenTable ? { tableId: chosenTable.id }
        : places.length ? { tables: places, ...(picked.length ? { seatIds: picked } : {}) }
          : { seatIds: picked }, token);
      haptic.commit();
      useReservation.getState().start({ ...h, slug, eventTitle: data.event.title });
      router.push({ pathname: '/checkout/[reservationId]', params: { reservationId: h.reservationId } });
    } catch (err) {
      haptic.error();
      setError(messageFor(err));
      setPicked([]);
      setTable(null);
      setPlacesState([]);
      void q.refetch(); // a seat taken under us shows as taken now
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <Header title="Seating Map" />

      <Container style={{ flex: 1 }}>
        {/* The venue as a quiet line, not a second title (2026-12-02). */}
        <View style={styles.venue}>
          <Icon name="pin" size={15} color={colors.accent} />
          <Text variant="small" weight="semibold" color={colors.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{venue || data.event.title}</Text>
        </View>

        {/* 2D or 3D, as two labelled tabs (2026-12-03, owner: "I can't know
            from where I can go to 3D" — it was a lone cube icon in the corner). */}
        {CAN_3D ? (
          <View style={styles.views} accessibilityRole="tablist">
            {([['2d', 'Seat map', 'map'], ['3d', '3D view', 'cube']] as const).map(([v, label, icon]) => {
              const on = view === v;
              return (
                <Pressable key={v} accessibilityRole="tab" accessibilityState={{ selected: on }}
                  accessibilityLabel={v === '3d' ? 'See the venue in 3D' : 'Seat map'}
                  onPress={() => { if (!on) { haptic.select(); setError(null); setView(v); } }}
                  style={[styles.viewTab, on && styles.viewTabOn]}>
                  <Icon name={icon} size={17} color={on ? colors.white : colors.text} strokeWidth={2} />
                  <Text variant="small" weight="bold" color={on ? colors.white : colors.text}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View style={{ flex: 1 }}>
          {view === '3d' ? (
            <Room3DView
              slug={slug}
              data={data}
              selectedSeatIds={picked}
              selectedTableIds={[...(table ? [table] : []), ...placesAt.keys()]}
              focusTierId={focus}
              onSeat={onSeat3d}
              onTable={onTable}
              onLocked={() => { haptic.error(); setError(PRIVATE_TABLE); }}
              onUnavailable={() => { setView('2d'); setError('3D isn’t available on this phone right now. Choose on the map.'); }}
              style={styles.map}
            />
          ) : (
            <SeatMapView
              model={model}
              currency={currency}
              selectedSeatIds={pickedSet}
              selectedTableId={table}
              placesTableIds={placesIds}
              chosenTableIds={new Set(placesAt.keys())}
              focusTiers={focusTiers}
              onSeat={onSeat}
              onTable={onTable}
              style={styles.map}
            />
          )}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.legend}>
          {data.tiers.map((t) => {
            const on = focus === t.id;
            return (
              <Pressable key={t.id} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${t.name}, ${money(t.priceCents, currency)}. Show only these seats`}
                onPress={() => { haptic.select(); setFocus(on ? null : t.id); }} style={[styles.legendItem, on && styles.legendOn, focus && !on && { opacity: 0.45 }]} hitSlop={4}>
                <View style={[styles.legendDot, { backgroundColor: colourOf(t.id) }]} />
                {/* The price beside the name: what a colour costs is the question the legend answers. */}
                <Text variant="small" weight="semibold">{t.name}</Text>
                <Text variant="small" color={colors.muted}>{money(t.priceCents, currency)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {/* Sold is not unavailable (owner, 2026-12-03). The 3D view carries
            its own key, in its own chair colours. */}
        {view === '2d' ? <SeatStateKey seats={data.seats} /> : null}
      </Container>

      <View style={[styles.bar, { paddingBottom: insets.bottom + space.md }]}>
        <Container style={{ gap: space.md }}>
          {/* What is chosen on the left, its price big on the right — "Selected
              Seats" as a heading over an empty line said nothing (2026-12-02). */}
          <View style={styles.sumRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="overline" color={colors.muted}>{nothing ? 'NO SEATS YET' : 'YOUR SEATS'}</Text>
              <Text variant="label" weight="semibold" numberOfLines={2} accessibilityLiveRegion="polite" color={nothing ? colors.muted : colors.text}>
                {nothing ? 'Tap a seat on the map' : summary}
              </Text>
            </View>
            {!nothing ? <Text style={styles.total}>{money(total, currency)}</Text> : null}
          </View>
          {error ? (
            <Animated.View entering={FadeIn.duration(150)}>
              <Text variant="small" color={colors.accent} accessibilityLiveRegion="assertive">{error}</Text>
            </Animated.View>
          ) : null}
          <Button label="Continue" onPress={() => { void next(); }} disabled={nothing} busy={busy} />
        </Container>
      </View>

      <PlacesSheet
        table={sheetTable}
        data={data}
        chosen={sheetTable ? placesAt.get(sheetTable.id) ?? 0 : 0}
        otherChosen={picked.length + placesCount(places.filter((p) => p.tableId !== sheetFor))}
        maxPerOrder={max}
        onSet={(n) => {
          if (!sheetFor) return;
          haptic.commit();
          setTable(null);
          setPlacesState(setPlaces(places, sheetFor, n));
          setSheetFor(null);
        }}
        onClose={() => setSheetFor(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  venue: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 32, marginBottom: space.sm },
  views: { flexDirection: 'row', gap: 4, padding: 4, marginBottom: space.md, borderRadius: 999, backgroundColor: colors.bgSunken },
  viewTab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, borderRadius: 999 },
  viewTabOn: { backgroundColor: colors.night },
  // Framed, on the organizer's own floor colour (SeatMapView paints it).
  map: { flex: 1, borderRadius: 20, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  legend: { flexGrow: 1, justifyContent: 'center', gap: space.sm, paddingVertical: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  legendOn: { borderColor: colors.text, borderWidth: 1.5 },
  legendDot: { width: 12, height: 12, borderRadius: 6 },
  total: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, letterSpacing: -0.4, color: colors.text },
  bar: { backgroundColor: colors.surface, paddingTop: space.lg, borderTopLeftRadius: 26, borderTopRightRadius: 26, shadowColor: '#111018', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: -4 }, elevation: 12 },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
