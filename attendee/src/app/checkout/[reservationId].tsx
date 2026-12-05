import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApiError, messageFor } from '@/api/client';
import {
  applyPromo, checkoutResult, claimFree, offlineOptions, quote, removePromo, reserveOffline, setAddons, startCheckout,
  type Buyer, type HolderInput, type OfflineOptions,
} from '@/api/endpoints';
import type { Breakdown, Quote } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { watchForReturn } from '@/lib/browserReturn';
import { trackPurchase } from '@/lib/discoveryTrack';
import { useNow } from '@/lib/countdown';
import { countdown, eventDay, eventTime, listedTime, money, price, splitName } from '@/lib/format';
import { useOfflinePayments } from '@/lib/offlinePayments';
import { resultPolling, useReservation } from '@/lib/reservation';
import { Card, Empty, Failed, Header, Stepper } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Field } from '@/ui/Field';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { PayMarks } from '@/ui/PayMarks';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';
import { inputColors, inputText } from '@/ui/inputLook';

const SITE = 'https://eventsli.com';
const DISCOUNT = /^Discount \((.+)\)$/;

/**
 * Checkout — the mockup's second lower frame: Order Summary (the event, the
 * seats), Subtotal / Fees / Total, Payment Method, Pay Now. Flat rows on
 * white, as drawn.
 *
 * Every amount is the SERVER's quote (GET /reservations/:id/quote); nothing
 * is added up here. What the organizer asks for is asked here too, in the
 * same plain style: extras, a discount code, a name per ticket, "whose guest
 * are you?", the policies they marked, and the terms, signed by typing a name.
 *
 * Paying is Stripe Checkout in an in-app browser (cards, Apple Pay, Google
 * Pay); the app shows Booking Confirmed only after the API says the order
 * exists. A free order is claimed directly.
 */
export default function Checkout() {
  const { reservationId } = useLocalSearchParams<{ reservationId: string }>();
  const insets = useSafeAreaInsets();
  const token = useToken();
  const user = useSession((s) => s.account?.user);
  const current = useReservation((s) => s.current);
  const qc = useQueryClient();
  const now = useNow(1000);

  // First and last name in two boxes, as the website's checkout (owner,
  // 2026-12-04: "add a field of last name separate"). The API still gets one
  // `name`; an account's full name is split at the first space to start.
  const [first, setFirst] = useState(() => splitName(user?.fullName).first);
  const [last, setLast] = useState(() => splitName(user?.fullName).last);
  const name = [first.trim(), last.trim()].filter(Boolean).join(' ');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState('');
  const [holders, setHolders] = useState<Record<string, { firstName: string; lastName: string }>>({});
  const [guestOf, setGuestOf] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  // Optional ticket names stay folded until asked for (2026-12-04: checkout too crowded).
  const [namesOpen, setNamesOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<'idle' | 'paying' | 'confirming' | 'paid'>('idle');
  const [addonQty, setAddonQty] = useState<Record<string, number> | null>(null);
  const [addonBusy, setAddonBusy] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const q = useQuery({ queryKey: ['quote', reservationId], queryFn: () => quote(reservationId), staleTime: 0, enabled: Boolean(reservationId) });
  const mine = current && current.reservationId === reservationId ? current : null;

  // PAY THE ORGANIZER DIRECTLY (2026-12-04, owner: "how can I buy manual?!"):
  // the website's offline checkout. Asked again when the total changes (a
  // code or an extra changes the amount owed). Any failure = card only.
  const [payMode, setPayMode] = useState<'card' | 'offline'>('card');
  const [methodId, setMethodId] = useState<string | null>(null);
  const opts = useQuery({
    queryKey: ['offline-options', reservationId, q.data?.totalCents],
    enabled: Boolean(q.data && q.data.totalCents > 0 && mine?.reservationToken),
    queryFn: async (): Promise<OfflineOptions> => {
      try {
        return (await offlineOptions(reservationId, mine!.reservationToken, token)) ?? { card: true, available: false };
      } catch {
        return { card: true, available: false };
      }
    },
    staleTime: 0,
  });

  if (addonQty === null && q.data) {
    setAddonQty(Object.fromEntries((q.data.addons ?? []).map((a) => [a.addonId, a.quantity])));
  }
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // Leaving checkout gives the seats back now, not 35 minutes from now
  // (lib/reservation.ts). Not once a Stripe session exists for the hold: that
  // session can still be paid, and the money must find its seats.
  useEffect(() => () => {
    const r = useReservation.getState();
    if (r.current?.reservationId === reservationId && !r.sessionId) r.abandon();
  }, [reservationId]);

  if (stage === 'paid') {
    return (
      <View style={styles.root}>
        <Header title="Checkout" />
        <Empty
          icon="tick"
          title="Payment received"
          body={token
            ? 'Your tickets are being issued. They will appear in My Tickets and your email in a minute or two. Please do not pay again.'
            : 'Your tickets are being issued and will arrive by email in a minute or two. Please do not pay again.'}
          action={token ? 'Go to My Tickets' : 'Back to Home'}
          onAction={() => { useReservation.getState().clear(); router.replace(token ? '/(tabs)/tickets' : '/(tabs)'); }}
        />
      </View>
    );
  }

  if (!mine) {
    return (
      <View style={styles.root}>
        <Header title="Checkout" />
        <Empty icon="clock" title="This hold has ended" body="Your seats went back on sale. Choose them again to book." action="Back to the event" onAction={() => router.back()} />
      </View>
    );
  }
  if (q.isLoading) {
    return (
      <View style={styles.root}>
        <Header title="Checkout" />
        <Container style={{ gap: space.lg, paddingTop: space.md }}>
          <Skeleton height={20} width="40%" /><Skeleton height={68} /><Skeleton height={120} />
        </Container>
      </View>
    );
  }
  if (q.isError || !q.data) {
    const ended = q.error instanceof ApiError && (q.error.code === 'RESERVATION_EXPIRED' || q.error.code === 'RESERVATION_NOT_FOUND');
    return (
      <View style={styles.root}>
        <Header title="Checkout" />
        {ended
          ? <Empty icon="clock" title="This hold has ended" body="Your seats went back on sale. Choose them again to book." action="Back to the event" onAction={() => { useReservation.getState().clear(); router.back(); }} />
          : <Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} />}
      </View>
    );
  }

  const qd = q.data;
  const hold = mine;
  const left = Date.parse(qd.expiresAt) - now;
  const free = qd.totalCents === 0;
  const slots = qd.holders?.mode && qd.holders.mode !== 'off' ? qd.holders.slots : [];
  // 'full' (2026-11-24): the organizer requires first AND last name on every ticket.
  const holderFull = qd.holders?.mode === 'full';
  const holderRequired = holderFull || qd.holders?.mode === 'required';
  const promoLine = qd.lines.find((l) => DISCOUNT.test(l.label));
  const promoCode = promoLine ? DISCOUNT.exec(promoLine.label)?.[1] ?? null : null;
  const seatsText = (qd.tickets ?? []).map((t) => `${t.name}${t.quantity > 1 ? ` × ${t.quantity}` : ''}`).join(', ');
  const oo = opts.data;
  const offlineOn = !free && Boolean(oo?.available);
  // Card off for this event (not yet verified for card) = paying the organizer is the only way.
  const offline = offlineOn && (oo!.card === false || payMode === 'offline');
  const lines = offline && oo?.lines ? oo.lines : qd.lines;
  const total = offline && Number.isFinite(oo?.totalCents) ? oo!.totalCents! : qd.totalCents;
  const dueText = oo?.dueAt ? [eventDay(oo.dueAt, qd.event.timezone), eventTime(oo.dueAt, qd.event.timezone)].filter(Boolean).join(' · ') : '';

  const merge = (b: Breakdown) => qc.setQueryData<Quote>(['quote', reservationId], (old) => (old ? { ...old, ...b } : old));

  function changeAddon(addonId: string, n: number) {
    const nextQty = { ...(addonQty ?? {}), [addonId]: n };
    setAddonQty(nextQty);
    setError(null);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      setAddonBusy(true);
      setAddons(reservationId, hold.reservationToken, Object.entries(nextQty).map(([id, quantity]) => ({ addonId: id, quantity })))
        .then(merge)
        .catch((err) => { setError(messageFor(err)); setAddonQty(null); void q.refetch(); })
        .finally(() => setAddonBusy(false));
    }, 450);
  }

  function buyer(): Buyer | null {
    if (!first.trim()) { setError('Enter your first name.'); return null; }
    // A paid order is signed with a full name; a free one needs only the first (owner, 2026-11-22).
    if (!free && !last.trim()) { setError('Enter your last name.'); return null; }
    if (!token && !free && !/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter the email your tickets should go to.'); return null; }
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) { setError('That email does not look right.'); return null; }
    if (phone.trim() && !/^[0-9+\-() ]{7,20}$/.test(phone.trim())) { setError('Enter the phone number with digits only.'); return null; }
    const list: HolderInput[] = slots.map((s, i) => {
      const h = holders[s.key] ?? { firstName: i === 0 ? first.trim() : '', lastName: i === 0 ? last.trim() : '' };
      return { key: s.key, firstName: h.firstName.trim(), lastName: h.lastName.trim() || undefined };
    });
    if (holderRequired && list.some((h) => !h.firstName)) { setError('Add a first name for every ticket.'); return null; }
    if (holderFull && list.some((h) => !h.lastName)) { setError('Add a last name for every ticket.'); return null; }
    if (qd.guestOf?.mode === 'required' && !guestOf) { setError(`Answer “${qd.guestOf.question}” to continue.`); return null; }
    if (offline && !methodId) { setError('Choose how you will pay the organizer.'); return null; }
    if (!agreed) { setError('Accept the terms to continue.'); return null; }
    return {
      name: name.trim(), email: email.trim() || undefined, phone: phone.trim() || undefined,
      acceptTerms: true, signature: { method: 'typed', name: name.trim() },
      holders: list.length ? list : undefined, guestOfHostId: guestOf,
    };
  }

  async function pay() {
    const b = buyer();
    if (!b) { haptic.error(); return; }
    setError(null);
    setStage('paying');
    try {
      if (free) {
        const r = await claimFree(reservationId, hold.reservationToken, b, token);
        useReservation.getState().clear();
        trackPurchase(qd.event.slug);
        router.replace({ pathname: '/checkout/confirmed', params: { orderId: r.orderId, count: String(r.ticketCount), title: qd.event.title } });
        return;
      }
      if (offline) {
        // Reserved, not paid: the hold now lasts until the payment deadline,
        // so it is no longer this screen's to release (clear, not abandon).
        const r = await reserveOffline(reservationId, hold.reservationToken, { ...b, methodId: methodId! }, token);
        await useOfflinePayments.getState().add({
          id: r.id, token: r.accessToken, title: qd.event.title, startsAt: qd.event.startsAt,
          amountCents: r.amountCents, currency: r.currency, dueAt: r.dueAt,
        });
        useReservation.getState().clear();
        haptic.success();
        router.replace({ pathname: '/checkout/offline/[id]', params: { id: r.id, token: r.accessToken, fresh: '1' } });
        return;
      }
      // The total on screen goes with it (2026-12-05): if the price moved since
      // (who pays the card fee changed), the API says PRICE_CHANGED instead of
      // opening Stripe at a total this person never saw.
      const session = await startCheckout(reservationId, hold.reservationToken, { ...b, expectedTotalCents: qd.totalCents }, token);
      useReservation.getState().setSession(session.sessionId);
      // Android resolves openBrowserAsync when the tab OPENS, not when it
      // closes (lib/browserReturn.ts); wait for the person to come back.
      const watch = Platform.OS === 'android' ? watchForReturn() : null;
      try {
        await WebBrowser.openBrowserAsync(session.checkoutUrl, { dismissButtonStyle: 'close', readerMode: false, controlsColor: colors.accent });
        if (watch) await watch.back;
      } finally {
        watch?.cancel();
      }
      setStage('confirming');
      await confirm(session.sessionId);
    } catch (err) {
      haptic.error();
      // Nothing was charged: show the new total, and they pay again from it.
      if (err instanceof ApiError && err.code === 'PRICE_CHANGED') await q.refetch();
      setError(messageFor(err));
      setStage('idle');
    }
  }

  async function confirm(sessionId: string) {
    let paid = false;
    for (let i = 0; i < resultPolling.tries; i += 1) {
      const r = await checkoutResult(sessionId).catch(() => null);
      if (r?.order) {
        useReservation.getState().clear();
        trackPurchase(qd.event.slug);
        router.replace({ pathname: '/checkout/confirmed', params: { orderId: r.order.id, title: qd.event.title } });
        return;
      }
      // Stripe says the session is finished (or paid) but no order yet: a
      // delayed payment method, or a webhook still on its way (T-036).
      if (r?.status === 'paid' || r?.sessionStatus === 'complete') paid = true;
      if (r && r.status === 'unpaid' && r.sessionStatus === 'open') break;
      await new Promise((res) => setTimeout(res, resultPolling.gapMs));
    }
    if (paid) {
      // The money arrived but the order is still being written. Paying again
      // would charge twice; the tickets follow by email (and My Tickets).
      trackPurchase(qd.event.slug);
      setStage('paid');
      return;
    }
    setStage('idle');
    setError('Payment was not completed. Your seats are still held — you can try again.');
  }

  const low = left < 120_000;

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Checkout" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.xl }}>
          {/* The owner's Home style (2026-11-28): a yellow-bar heading, the content in a soft white card. */}
          <View>
            <GroupTitle title="Order Summary" />
            <Card style={{ paddingVertical: space.sm }}>
            <View style={styles.event}>
              <Cover uri={qd.event.coverUrl} title={qd.event.title} style={styles.thumb} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="title" numberOfLines={2}>{qd.event.title}</Text>
                <Text variant="small" color={colors.muted}>{[eventDay(qd.event.startsAt, qd.event.timezone), listedTime(qd.event.startsAt, qd.event.timezone)].filter(Boolean).join(' · ')}</Text>
                {qd.event.venue ? <Text variant="small" color={colors.muted} numberOfLines={1}>{qd.event.venue}</Text> : null}
              </View>
            </View>
            {/* What is being bought, full width under a small label — the old
                80pt label column squeezed it into a narrow strip (2026-12-02). */}
            {seatsText ? (
              <View style={[styles.what, styles.rule]}>
                <Text variant="overline" color={colors.muted}>{hold.tableLabel ? 'TABLE' : seatsText.includes('Row') || seatsText.includes('Seat') ? 'SEATS' : qd.admits > 1 ? 'TICKETS' : 'TICKET'}</Text>
                <Text variant="label" weight="semibold">{seatsText}</Text>
                {qd.admits > 1 ? <Text variant="small" color={colors.muted}>{qd.admits} tickets</Text> : null}
              </View>
            ) : null}
            {/* The sums: quiet lines, then the Total set apart by a heavier rule. */}
            <View style={{ paddingTop: space.sm }}>
              {lines.map((l) => (
                <View key={l.label} style={styles.line}>
                  <Text variant="small" style={{ flex: 1 }} color={l.amountCents < 0 ? colors.success : colors.muted}>{l.label === 'Tickets' ? 'Subtotal' : l.label}</Text>
                  <Text variant="small" weight="semibold" color={l.amountCents < 0 ? colors.success : colors.text}>{money(l.amountCents, qd.currency)}</Text>
                </View>
              ))}
            </View>
            <View style={styles.totalRow}>
              <Text variant="title" style={{ flex: 1 }}>Total</Text>
              <Text style={styles.totalValue}>{free ? 'Free' : money(total, qd.currency)}</Text>
            </View>
            </Card>
          </View>

          {/* As drawn: Payment Method straight after the totals. */}
          {offlineOn && oo ? (
            <View>
              <GroupTitle title="How will you pay?" />
              <View style={{ gap: space.md }}>
                {oo.card !== false ? (
                  <PayChoice
                    on={!offline}
                    icon="card"
                    title="Pay by card now"
                    amount={money(qd.totalCents, qd.currency)}
                    note="Card, Apple Pay or Google Pay. Your tickets arrive straight away."
                    onPress={() => { haptic.select(); setPayMode('card'); setError(null); }}
                  >
                    <PayMarks />
                  </PayChoice>
                ) : null}
                <PayChoice
                  on={offline}
                  icon="cash"
                  title="Pay the organizer directly"
                  amount={money(oo.totalCents ?? qd.totalCents, oo.currency ?? qd.currency)}
                  note={`${(oo.methods ?? []).map((m) => m.label).join(", ") || "Pay them yourself"} — by ${dueText}. Your seats are held; the tickets come once the organizer confirms the payment.`}
                  onPress={() => { haptic.select(); setPayMode('offline'); setError(null); }}
                >
                  {offline ? (
                    <View style={{ gap: space.sm }}>
                      <Text variant="overline" color={colors.muted}>PAY WITH</Text>
                      {(oo.methods ?? []).map((m) => {
                        const picked = methodId === m.id;
                        return (
                          <Pressable key={m.id} accessibilityRole="radio" accessibilityState={{ checked: picked }}
                            accessibilityLabel={`${m.label}${m.requireProof ? ', receipt required' : ''}`}
                            onPress={() => { haptic.select(); setMethodId(m.id); setError(null); }}
                            style={({ pressed }) => [styles.method, picked && styles.methodOn, pressed && { opacity: 0.7 }]}>
                            <View style={[styles.radio, picked && styles.radioOn]}>{picked ? <View style={styles.radioDot} /> : null}</View>
                            <View style={{ flex: 1 }}>
                              <Text variant="label" weight="semibold">{m.label}</Text>
                              {m.requireProof ? <Text variant="caption" color={colors.muted}>Receipt required after paying</Text> : null}
                            </View>
                          </Pressable>
                        );
                      })}
                      <Text variant="caption" color={colors.muted}>The organizer’s payment details and your reference come on the next screen and by email.</Text>
                    </View>
                  ) : null}
                </PayChoice>
              </View>
            </View>
          ) : !free ? (
            <View>
              <GroupTitle title="Payment Method" />
              <Card><PayMarks /></Card>
            </View>
          ) : null}

          {!free || promoCode ? <Promo code={promoCode} reservationId={reservationId} reservationToken={hold.reservationToken} onQuote={merge} /> : null}

          {qd.addonsOffered?.length ? (
            <View>
              <GroupTitle title={addonBusy ? 'Extras · updating…' : 'Extras'} />
              <Card style={{ paddingVertical: space.xs }}>
              {qd.addonsOffered.map((a, i) => {
                const n = addonQty?.[a.id] ?? 0;
                const cap = Math.max(n, Math.min(qd.admits, a.remaining ?? qd.admits));
                return (
                  <View key={a.id} style={[styles.row, i < qd.addonsOffered!.length - 1 && styles.rule]}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="label" weight="bold">{a.name}</Text>
                      <Text variant="small" color={colors.muted}>{price(a.priceCents, qd.currency)} each</Text>
                    </View>
                    <Stepper label={`${a.name}, how many`} value={n} max={cap} onChange={(v) => changeAddon(a.id, v)} />
                  </View>
                );
              })}
              </Card>
            </View>
          ) : null}

          <View>
            <GroupTitle title="Your Details" />
            <Card style={{ gap: space.md }}>
            <View style={styles.names}>
              <View style={{ flex: 1 }}><Field label="First name" value={first} onChangeText={setFirst} autoComplete="given-name" textContentType="givenName" /></View>
              <View style={{ flex: 1 }}><Field label="Last name" placeholder={free ? 'Optional' : undefined} value={last} onChangeText={setLast} autoComplete="family-name" textContentType="familyName" /></View>
            </View>
            {/* Always shown (owner, 2026-12-02: "where email?"). Signed in, it
                starts as the account's email; the API sends the tickets to the
                one written here and still files the order under the account. */}
            <Field
              label={free && !token ? 'Email (optional)' : 'Email for your tickets'}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
            />
            {token ? <Text variant="caption" color={colors.muted} style={{ marginTop: -space.xs }}>Your tickets also stay in My Tickets.</Text> : null}
            <Field label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" />
            </Card>
          </View>

          {slots.length && !holderRequired && !namesOpen ? (
            <Pressable accessibilityRole="button" onPress={() => { haptic.select(); setNamesOpen(true); }}
              style={({ pressed }) => [styles.addNames, pressed && { opacity: 0.7 }]}>
              <Icon name="users" size={20} color={colors.text} />
              <View style={{ flex: 1 }}>
                <Text variant="label" weight="semibold">Add a name to each ticket</Text>
                <Text variant="caption" color={colors.muted}>Optional — printed on each ticket</Text>
              </View>
              <Icon name="plus" size={18} color={colors.accent} />
            </Pressable>
          ) : slots.length ? (
            <View>
              <GroupTitle title="Names on the tickets" />
              <Text variant="small" color={colors.muted} style={{ marginBottom: space.md }}>{holderFull ? 'First and last name for every ticket.' : holderRequired ? 'A first name for every ticket.' : 'Optional — printed on each ticket.'}</Text>
              {/* In a card like every other part of checkout (2026-12-02). */}
              <Card style={{ gap: space.lg }}>
                {slots.map((s, i) => {
                  const h = holders[s.key] ?? { firstName: i === 0 ? first.trim() : '', lastName: i === 0 ? last.trim() : '' };
                  const set = (patch: Partial<typeof h>) => setHolders((prev) => ({ ...prev, [s.key]: { ...h, ...patch } }));
                  return (
                    <View key={s.key} style={[{ gap: space.sm }, i > 0 && styles.slotRule]}>
                      <View style={styles.slotHead}>
                        <View style={styles.slotNum}><Text variant="caption" weight="bold" color={colors.onHighlight}>{i + 1}</Text></View>
                        <Text variant="small" weight="semibold" style={{ flex: 1 }}>{[s.tierName, s.place].filter(Boolean).join(' · ') || s.title}</Text>
                      </View>
                      <View style={styles.pair}>
                        <View style={{ flex: 1 }}><Field label="First name" value={h.firstName} onChangeText={(v) => set({ firstName: v })} /></View>
                        <View style={{ flex: 1 }}><Field label="Last name" value={h.lastName} onChangeText={(v) => set({ lastName: v })} /></View>
                      </View>
                    </View>
                  );
                })}
              </Card>
            </View>
          ) : null}

          {qd.guestOf ? (
            <View style={{ gap: space.sm }}>
              <Text variant="title" accessibilityRole="header">{qd.guestOf.question}</Text>
              <View style={styles.hosts}>
                {qd.guestOf.hosts.map((h) => {
                  const on = guestOf === h.id;
                  return (
                    <Pressable key={h.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => { haptic.select(); setGuestOf(on ? null : h.id); }}
                      style={[styles.host, on && styles.hostOn]}>
                      <Text variant="small" weight="semibold" color={on ? colors.white : colors.text}>{h.name}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* The policies and the signature, together in one card at the end. */}
          <Card style={{ gap: space.sm, paddingVertical: space.sm }}>
          {qd.policies?.length ? (
            <View>
              {qd.policies.map((p) => <Policy key={p.id} title={p.title} body={p.body} />)}
            </View>
          ) : null}

          {/* The "Terms" link sits inside the checkbox, out of a screen reader's
              reach as a link — so the checkbox carries "Read the terms" as an
              action of its own (2026-12-02). */}
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} onPress={() => { haptic.select(); setAgreed((v) => !v); }} style={styles.agree}
            accessibilityLabel={`I agree to the Terms and sign this order as ${name.trim() || 'my full name'}`}
            accessibilityActions={[{ name: 'activate' }, { name: 'terms', label: 'Read the terms' }]}
            onAccessibilityAction={(ev) => {
              if (ev.nativeEvent.actionName === 'activate') { haptic.select(); setAgreed((v) => !v); }
              if (ev.nativeEvent.actionName === 'terms') void WebBrowser.openBrowserAsync(`${SITE}/terms`);
            }}>
            <View style={[styles.box, agreed && styles.boxOn]}>{agreed ? <Icon name="tick" size={15} color={colors.white} strokeWidth={2.8} /> : null}</View>
            <Text variant="small" style={{ flex: 1 }}>
              I agree to the{' '}
              <Text variant="small" weight="bold" color={colors.accent} onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/terms`); }}>Terms</Text>
              {' '}and sign this order as <Text variant="small" weight="bold">{name.trim() || 'my full name'}</Text>.
            </Text>
          </Pressable>
          </Card>

          {error ? <Text variant="small" weight="semibold" color={colors.accent} accessibilityLiveRegion="assertive">{error}</Text> : null}
        </Container>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: insets.bottom + space.md }]}>
        <Container style={{ gap: space.sm }}>
          {/* The hold's clock, next to the button it is a deadline for. */}
          <View style={styles.timer} accessibilityLiveRegion="polite">
            <Icon name="clock" size={15} color={low ? colors.accent : colors.muted} />
            <Text variant="caption" weight="semibold" color={low ? colors.accent : colors.muted}>
              {left > 0 ? `Seats held for ${countdown(left)}` : 'Your hold has ended'}
            </Text>
          </View>
          <Button
            label={stage === 'confirming' ? 'Confirming payment…' : free ? 'Get My Tickets' : offline ? 'Reserve and get payment details' : `Pay ${money(qd.totalCents, qd.currency)}`}
            onPress={() => { void pay(); }}
            busy={stage !== 'idle'}
            disabled={left <= 0 || addonBusy}
          />
        </Container>
      </View>
    </KeyboardAvoidingView>
  );
}

/** A quiet group title, as Settings' groups: small grey capitals (2026-12-04: the five yellow-bar headings made checkout shout). */
function GroupTitle({ title }: { title: string }) {
  return <Text variant="overline" color={colors.muted} accessibilityRole="header" style={styles.groupTitle}>{title.toUpperCase()}</Text>;
}

/** A discount code: "Have a discount code?", then a field; applied on the server. */
function Promo({ code, reservationId, reservationToken, onQuote }: {
  code: string | null; reservationId: string; reservationToken: string; onQuote: (b: Breakdown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    if (text.trim().length < 2) { setError('Enter a discount code.'); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await applyPromo(reservationId, reservationToken, text.trim());
      haptic.success();
      onQuote(r.quote);
      setText('');
      setOpen(false);
    } catch (err) {
      haptic.error();
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try { onQuote((await removePromo(reservationId, reservationToken)).quote); } catch (err) { setError(messageFor(err)); } finally { setBusy(false); }
  }

  if (code) {
    return (
      <View style={styles.promoLine}>
        <Icon name="tag" size={16} color={colors.success} />
        <Text variant="small" weight="bold" color={colors.success} style={{ flex: 1 }}>{code} applied</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Remove discount code ${code}`} onPress={() => { void remove(); }} hitSlop={8} disabled={busy}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.xs }}>
          <Text variant="small" weight="semibold" color={colors.accent}>Remove</Text>
        </Pressable>
      </View>
    );
  }
  if (!open) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.promoLine} hitSlop={6}>
        <Icon name="tag" size={16} color={colors.accent} />
        <Text variant="small" weight="semibold" color={colors.accent}>Have a discount code?</Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: space.xs, marginTop: space.sm }}>
      <View style={styles.promoRow}>
        <TextInput {...inputColors}
          value={text}
          onChangeText={(v) => { setText(v.toUpperCase()); setError(null); }}
          placeholder="Discount code"
          placeholderTextColor={colors.placeholder}
          autoCapitalize="characters"
          autoCorrect={false}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => { void apply(); }}
          accessibilityLabel="Discount code"
          style={[styles.promoInput, inputText]}
          maxFontSizeMultiplier={1.4}
        />
        <Button label="Apply" size="sm" variant="dark" busy={busy} onPress={() => { void apply(); }} />
      </View>
      {error ? <Text variant="caption" color={colors.accent} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

function Policy({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)} style={[styles.policy, styles.rule]}>
      <View style={styles.policyHead}>
        <Text variant="label" weight="semibold" style={{ flex: 1 }}>{title}</Text>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} color={colors.subtle} />
      </View>
      {open ? <Text variant="small" color={colors.muted}>{body}</Text> : null}
    </Pressable>
  );
}

const hair = StyleSheet.hairlineWidth * 2;
/**
 * One way to pay, as a card you tap (the website's two choice cards): a
 * radio, an icon tile, the title with its amount opposite (paying the
 * organizer carries no card fee, so the two can differ), one line on what
 * happens next, and — when chosen — what goes with it.
 */
function PayChoice({ on, icon, title, amount, note, onPress, children }: {
  on: boolean; icon: IconName; title: string; amount: string; note: string; onPress: () => void; children?: React.ReactNode;
}) {
  return (
    <View style={[styles.choice, on && styles.choiceOn]}>
      <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${title}, ${amount}`} onPress={onPress}
        style={({ pressed }) => [styles.choiceHead, pressed && { opacity: 0.75 }]}>
        <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.radioDot} /> : null}</View>
        <View style={[styles.choiceIcon, on && { backgroundColor: colors.coral50 }]}><Icon name={icon} size={20} color={on ? colors.accent : colors.text} /></View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.sm }}>
            <Text variant="label" weight="bold" style={{ flex: 1 }}>{title}</Text>
            <Text variant="label" weight="bold">{amount}</Text>
          </View>
          <Text variant="caption" color={colors.muted}>{note}</Text>
        </View>
      </Pressable>
      {on && children ? <View style={styles.choiceBody}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  groupTitle: { marginBottom: space.sm, paddingLeft: space.xs },
  addNames: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, padding: space.md, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  choice: { borderRadius: 18, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.white, overflow: 'hidden' },
  choiceOn: { borderColor: colors.accent },
  choiceHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, minHeight: 64 },
  choiceIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center' },
  choiceBody: { paddingHorizontal: space.md, paddingBottom: space.md, paddingTop: space.xs },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  method: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  methodOn: { borderColor: colors.accent, backgroundColor: colors.coral50 },
  names: { flexDirection: 'row', gap: space.md },
  root: { flex: 1, backgroundColor: colors.bg },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
  event: { flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: space.lg },
  thumb: { width: 76, height: 76, borderRadius: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  rule: { borderBottomWidth: hair, borderBottomColor: colors.border },
  what: { gap: 2, paddingVertical: space.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6 },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm, paddingTop: space.md, paddingBottom: space.xs, borderTopWidth: 1.5, borderTopColor: colors.text },
  totalValue: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, letterSpacing: -0.5, color: colors.text },
  slotRule: { paddingTop: space.lg, borderTopWidth: hair, borderTopColor: colors.border },
  slotHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  slotNum: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', gap: space.sm },
  hosts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  host: { paddingHorizontal: space.lg, minHeight: 44, borderRadius: 999, backgroundColor: colors.bgSunken, justifyContent: 'center' },
  hostOn: { backgroundColor: colors.accent },
  policy: { gap: space.sm, paddingVertical: space.md },
  policyHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  agree: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.8, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  promoLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  promoRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  promoInput: { flex: 1, minHeight: 44, paddingHorizontal: space.lg, borderRadius: 12, backgroundColor: colors.bgSunken, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: 1, color: colors.text },
  bar: { backgroundColor: colors.surface, paddingTop: space.lg, borderTopLeftRadius: 26, borderTopRightRadius: 26, shadowColor: '#111018', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: -4 }, elevation: 12 },
});
