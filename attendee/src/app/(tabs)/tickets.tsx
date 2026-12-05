import { createEventInCalendarAsync } from 'expo-calendar/legacy';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import type { Order } from '@/api/types';
import { useToken } from '@/auth/session';
import { isUpcoming, useTickets } from '@/hooks/useTickets';
import { eventDay, listedTime, money } from '@/lib/format';
import { useOfflinePayments } from '@/lib/offlinePayments';
import { Empty, Failed, ScreenTitle, Section, Segmented } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { FlyerBand } from '@/ui/FlyerBand';
import { Icon } from '@/ui/Icon';
import { Container, useLayout } from '@/ui/layout';
import { Skeleton } from '@/ui/motion';
import { QrCode } from '@/ui/QrCode';
import { drawableCode, noCodeReason } from '@/lib/ticketCode';
import { Text } from '@/ui/Text';
import { colors, shadow, space } from '@/ui/theme';

const SITE = 'https://eventsli.com';

/**
 * My Tickets — the mockup's frame: "Upcoming (1) | Past", then each ticket
 * as its event's photo with a white card over it — the name, the date, the
 * place, the QR code itself, the ticket number — and Add to Calendar and
 * Share Ticket under it. The code is drawn on the phone (QrCode.tsx) and the
 * list is cached, so it shows at a door with no signal.
 *
 * An order of several tickets shows the first here; the card opens all of
 * them, one QR each.
 */
export default function Tickets() {
  const insets = useSafeAreaInsets();
  const token = useToken();
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const q = useTickets();
  const { gutter, tablet } = useLayout();

  const title = (
    <Container><ScreenTitle title="My Tickets" /><AwaitingPayments /></Container>
  );

  if (!token) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        {title}
        <Empty icon="ticket" title="Your tickets live here" body="Sign in to see the tickets you booked — even ones bought as a guest with the same email."
          action="Sign In" onAction={() => router.push('/sign-in')} secondary="Create an account" onSecondary={() => router.push('/sign-up')} />
      </View>
    );
  }

  const orders = q.data ?? [];
  const upcoming = orders.filter((o) => isUpcoming(o)).sort((a, b) => Date.parse(a.event!.startsAt) - Date.parse(b.event!.startsAt));
  const past = orders.filter((o) => !isUpcoming(o)).sort((a, b) => Date.parse(b.event?.startsAt ?? b.purchasedAt) - Date.parse(a.event?.startsAt ?? a.purchasedAt));
  // NEXT UP gets the big card with its code, ready for the door; everything
  // after it is a compact row, so a person with five events sees all five
  // (2026-12-02: one ticket filled the whole screen).
  const [nextUp, ...later] = upcoming;
  const shown = tab === 'upcoming' ? later : past;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {title}
      <Container>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'upcoming', label: `Upcoming${upcoming.length ? ` (${upcoming.length})` : ''}` },
            { value: 'past', label: `Past${past.length ? ` (${past.length})` : ''}` },
          ]}
          style={{ marginBottom: space.md }}
        />
      </Container>

      {q.isLoading ? (
        <Container style={{ gap: space.md }}><Skeleton height={130} round={16} /><Skeleton height={300} round={16} /></Container>
      ) : q.isError && !q.data ? (
        <Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(o) => o.orderId}
          contentContainerStyle={[styles.list, { paddingHorizontal: gutter }, tablet && { alignItems: 'center' }]}
          refreshControl={<RefreshControl tintColor={colors.accent} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
          ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
          ListHeaderComponent={tab === 'upcoming' && nextUp ? (
            <View style={styles.headWrap}>
              <TicketCard order={nextUp} />
              {later.length ? <Section title="Coming up" style={{ marginTop: space.xxl }} /> : null}
            </View>
          ) : undefined}
          renderItem={({ item }) => <TicketRow order={item} past={tab === 'past'} />}
          ListEmptyComponent={tab === 'upcoming' && nextUp ? undefined : (
            <Empty
              icon="ticket"
              title={tab === 'upcoming' ? 'No upcoming tickets' : 'No past tickets'}
              body={tab === 'upcoming' ? 'When you book an event, your tickets appear here.' : undefined}
              action={tab === 'upcoming' ? 'Explore Events' : undefined}
              onAction={tab === 'upcoming' ? () => router.push('/(tabs)/explore') : undefined}
            />
          )}
        />
      )}
    </View>
  );
}

function TicketCard({ order }: { order: Order }) {
  const e = order.event!;
  const live = order.tickets.filter((t) => !t.transferredAway);
  // The first ticket that can still get in; a voided one never shows a code.
  const first = live.find((t) => drawableCode(t, false)) ?? live[0];
  const code = first ? drawableCode(first, Boolean(e.cancelled)) : null;
  const open = () => router.push({ pathname: '/ticket/[orderId]', params: { orderId: order.orderId } });

  const addToCalendar = () => {
    createEventInCalendarAsync({
      title: e.title,
      startDate: new Date(e.startsAt),
      endDate: new Date(e.endsAt || Date.parse(e.startsAt) + 3 * 3_600_000),
      location: [e.venue, e.city].filter(Boolean).join(', ') || undefined,
      url: `${SITE}/e/${e.slug}`,
      timeZone: e.timezone ?? undefined,
    }).catch(() => undefined);
  };

  return (
    <View style={styles.ticket}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${e.title}. Show ${live.length > 1 ? `all ${live.length} tickets` : 'the ticket'}`} onPress={open} style={[styles.card, shadow.raised]}>
        {/* The flyer whole, never cropped (ui/FlyerBand, 2026-12-03). */}
        <FlyerBand uri={e.coverUrl ?? null} title={e.title} style={styles.band}>
          <Text variant="overline" color={colors.highlight}>NEXT UP</Text>
          <Text variant="title" color={colors.white} numberOfLines={2}>{e.title}</Text>
          <Text variant="small" color="rgba(255,255,255,0.85)" numberOfLines={1}>{whenText(e)}</Text>
          {e.venue ? <Text variant="small" color="rgba(255,255,255,0.65)" numberOfLines={1}>{e.venue}</Text> : null}
        </FlyerBand>
        <View style={styles.cardBody}>
        {e.cancelled ? (
          <Text variant="small" weight="bold" color={colors.accent} align="center" style={{ marginVertical: space.lg }}>This event was cancelled</Text>
        ) : code ? (
          <View style={styles.qr}><QrCode value={code} size={170} /></View>
        ) : (
          <View style={[styles.qr, styles.noQr]}><Text variant="small" color={colors.muted} align="center">{first && noCodeReason(first, false) === 'void' ? 'Ticket cancelled' : 'No code yet'}</Text></View>
        )}
        <View style={styles.cardFoot}>
          {first ? <Text variant="caption" color={colors.muted}>Ticket #{first.id.slice(0, 8).toUpperCase()}</Text> : null}
          <Text variant="small" weight="semibold" color={colors.accent}>{live.length > 1 ? `Show all ${live.length} tickets` : 'Open ticket'} ›</Text>
        </View>
        </View>
      </Pressable>
      {/* Side by side, small — two full-width grey buttons under every ticket made the list endless. */}
      <View style={styles.actions}>
        <Button label="Calendar" icon="calendarPlus" variant="soft" size="sm" onPress={addToCalendar} style={{ flex: 1 }} />
        <Button label="Share" icon="share" variant="soft" size="sm" onPress={() => { void Share.share({ message: `I'm going to ${e.title} — ${SITE}/e/${e.slug}` }); }} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/**
 * Reservations waiting for the person to pay the organizer (2026-12-04):
 * one row each, back to its payment page. Gone once settled.
 */
function AwaitingPayments() {
  const list = useOfflinePayments((s) => s.list);
  useEffect(() => { void useOfflinePayments.getState().load(); }, []);
  if (!list.length) return null;
  return (
    <View style={{ gap: space.sm, marginBottom: space.md }}>
      {list.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`${p.title}: awaiting your payment of ${money(p.amountCents, p.currency)}`}
          onPress={() => router.push({ pathname: '/checkout/offline/[id]', params: { id: p.id, token: p.token } })}
          style={({ pressed }) => [styles.awaiting, pressed && { opacity: 0.7 }]}>
          <View style={styles.awaitingIcon}><Icon name="cash" size={20} color={colors.warning} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="caption" weight="bold" color={colors.warning}>AWAITING PAYMENT · {money(p.amountCents, p.currency)}</Text>
            <Text variant="label" weight="semibold" numberOfLines={1}>{p.title}</Text>
            <Text variant="caption" color={colors.muted}>Pay the organizer by {eventDay(p.dueAt, null)}</Text>
          </View>
          <Icon name="chevronRight" size={18} color={colors.subtle} />
        </Pressable>
      ))}
    </View>
  );
}

/** "Fri, Dec 11 · 9:00 PM" — no "12:00 AM" for an event with no time entered. */
function whenText(e: NonNullable<Order['event']>): string {
  return [eventDay(e.startsAt, e.timezone), listedTime(e.startsAt, e.timezone)].filter(Boolean).join(' · ');
}

/** Every other order: the flyer, the name, when and where, how many tickets. */
function TicketRow({ order, past }: { order: Order; past: boolean }) {
  const e = order.event!;
  const n = order.tickets.filter((t) => !t.transferredAway).length;
  const used = past && order.tickets.some((t) => t.scannedAt);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${e.title}, ${whenText(e)}, ${n} ${n === 1 ? 'ticket' : 'tickets'}`}
      onPress={() => router.push({ pathname: '/ticket/[orderId]', params: { orderId: order.orderId } })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <Cover uri={e.coverUrl ?? null} title={e.title} style={past ? { ...styles.rowThumb, opacity: 0.75 } : styles.rowThumb} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text variant="label" weight="semibold" numberOfLines={2}>{e.title}</Text>
        <Text variant="small" color={colors.muted} numberOfLines={1}>{whenText(e)}</Text>
        {e.venue ? <Text variant="small" color={colors.muted} numberOfLines={1}>{e.venue}</Text> : null}
        <View style={styles.rowChips}>
          <View style={styles.chip}><Icon name="ticket" size={13} color={colors.text} /><Text variant="caption" weight="semibold">{n} {n === 1 ? 'ticket' : 'tickets'}</Text></View>
          {e.cancelled ? <View style={[styles.chip, { backgroundColor: colors.coral50 }]}><Text variant="caption" weight="semibold" color={colors.accent}>Cancelled</Text></View>
            : used ? <View style={styles.chip}><Icon name="check" size={13} color={colors.text} /><Text variant="caption" weight="semibold">Attended</Text></View> : null}
        </View>
      </View>
      <Icon name="chevronRight" size={18} color={colors.subtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  list: { paddingBottom: space.xxl, flexGrow: 1 },
  headWrap: { width: '100%', maxWidth: 480, alignSelf: 'center' },
  ticket: { width: '100%', maxWidth: 480 },
  // One card: the flyer band on top, the code below (the cropped banner is gone).
  card: { backgroundColor: colors.white, borderRadius: 20, overflow: 'hidden' },
  band: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  cardBody: { paddingVertical: space.lg, paddingHorizontal: space.lg, gap: 4, alignItems: 'center' },
  qr: { marginVertical: space.md, padding: 4, backgroundColor: colors.white },
  noQr: { width: 170, height: 170, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgSunken, borderRadius: 12 },
  cardFoot: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border, borderStyle: 'dashed' },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  row: { width: '100%', maxWidth: 480, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  rowThumb: { width: 76, height: 95, borderRadius: 12 },
  rowChips: { flexDirection: 'row', gap: space.xs, marginTop: 4 },
  awaiting: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 18, borderWidth: 1, borderColor: colors.sun300, backgroundColor: colors.sun100 },
  awaitingIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.bgSunken },
});
