import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/client';
import { resendOrder, resendTickets } from '@/api/endpoints';
import type { Order } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { isUpcoming, useTickets } from '@/hooks/useTickets';
import { useNow } from '@/lib/countdown';
import { showDialog } from '@/lib/dialog';
import { eventDay, listedTime } from '@/lib/format';
import { Header, Section } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Field } from '@/ui/Field';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

const RECENT_DAYS = 60;

/**
 * Resend my tickets — a page of its own (2026-12-03, owner: "create a
 * professional amazing page for this, and it must check if the organizer
 * allows it or not"). It was a small sheet with one email field.
 *
 *   Your events      signed in: each order with an Email button, sent to the
 *                    address on the order (shown masked). Where the event's
 *                    organizer turned resends off (events.allow_ticket_resend)
 *                    the row says so instead, and the server refuses anyway.
 *   Booked as a guest   an address to look up; the server sends only to the
 *                    address on an order and answers the same either way, so
 *                    it never tells anyone who bought what.
 *   Help             spam folders, waiting a minute, and that My Tickets works
 *                    offline whatever the inbox says.
 */
export default function ResendTickets() {
  const token = useToken();
  const account = useSession((s) => s.account);
  const q = useTickets();

  const now = useNow(60_000);
  const own = (q.data ?? []).filter((o) => o.event && !o.received);
  const coming = own.filter((o) => isUpcoming(o, now)).sort((a, b) => Date.parse(a.event!.startsAt) - Date.parse(b.event!.startsAt));
  const recent = own.filter((o) => !isUpcoming(o, now) && now - Date.parse(o.event!.startsAt) < RECENT_DAYS * 86_400_000)
    .sort((a, b) => Date.parse(b.event!.startsAt) - Date.parse(a.event!.startsAt));

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Resend tickets" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xxl * 2 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.xxl }}>
          {/* The promise, first: where they go and where they never go. */}
          <View style={styles.hero}>
            <View style={styles.art} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={styles.envelope}><Icon name="mail" size={40} color={colors.accent} strokeWidth={1.8} /></View>
              <View style={styles.badge}><Icon name="ticket" size={18} color={colors.onHighlight} strokeWidth={2.2} /></View>
            </View>
            <Text variant="heading" align="center" accessibilityRole="header">Your tickets, back in your inbox</Text>
            <Text variant="body" color={colors.muted} align="center">
              We email them to the address you booked with, and never anywhere else.
            </Text>
          </View>

          {token ? (
            <View>
              <Section title="Your events" />
              {q.isLoading ? (
                <View style={{ gap: space.sm }}><Skeleton height={86} round={18} /><Skeleton height={86} round={18} /></View>
              ) : coming.length + recent.length ? (
                <View style={{ gap: space.lg }}>
                  {coming.length ? <OrderGroup label="COMING UP" orders={coming} token={token} /> : null}
                  {recent.length ? <OrderGroup label="RECENTLY" orders={recent} token={token} /> : null}
                </View>
              ) : (
                <View style={styles.empty}>
                  <Icon name="ticket" size={22} color={colors.muted} />
                  <Text variant="small" color={colors.muted} style={{ flex: 1 }}>No tickets on this account yet. Booked as a guest? Look them up below.</Text>
                </View>
              )}
            </View>
          ) : null}

          <GuestLookup signedIn={Boolean(token)} defaultEmail={account?.user.email ?? ''} />

          <View>
            <Section title="Not arriving?" />
            <View style={styles.card}>
              <HelpRow icon="search" title="Check spam and promotions" body="Ticket emails come from Eventsli and sometimes land there." />
              <View style={styles.line} />
              <HelpRow icon="clock" title="Give it a minute or two" body="Emails usually arrive within a minute, sometimes a little longer." />
              <View style={styles.line} />
              <HelpRow icon="qr" title="Your tickets are in the app" body="My Tickets shows every QR code, even with no signal at the door." />
            </View>
            {token ? (
              <Button label="Open My Tickets" icon="ticket" variant="soft" onPress={() => router.push('/(tabs)/tickets')} style={{ marginTop: space.md }} />
            ) : null}
          </View>
        </Container>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

type RowState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'sent'; to: string | null } | { kind: 'error'; message: string };

function OrderGroup({ label, orders, token }: { label: string; orders: Order[]; token: string }) {
  return (
    <View>
      <Text variant="overline" color={colors.muted} style={styles.groupTitle} accessibilityRole="header">{label}</Text>
      <View style={styles.card}>
        {orders.map((o, i) => (
          <View key={o.orderId}>
            {i > 0 ? <View style={styles.line} /> : null}
            <OrderRow order={o} token={token} />
          </View>
        ))}
      </View>
    </View>
  );
}

/** One order: the poster, when, how many tickets and where they go — and Email, or why not. */
function OrderRow({ order, token }: { order: Order; token: string }) {
  const e = order.event!;
  const [state, setState] = useState<RowState>({ kind: 'idle' });
  const n = order.tickets.filter((t) => !t.transferredAway).length;
  const when = [eventDay(e.startsAt, e.timezone), listedTime(e.startsAt, e.timezone)].filter(Boolean).join(' · ');
  // An older API sends no canResend; the server still decides.
  const allowed = order.canResend !== false && !e.cancelled;

  async function send() {
    setState({ kind: 'busy' });
    try {
      const r = await resendOrder(token, order.orderId);
      haptic.success();
      setState({ kind: 'sent', to: r.to ?? order.resendTo ?? null });
    } catch (err) {
      haptic.error();
      if (err instanceof ApiError && err.code === 'RESEND_DISABLED') {
        setState({ kind: 'idle' });
        explainOff(order);
        return;
      }
      setState({ kind: 'error', message: messageFor(err) });
    }
  }

  return (
    <View style={styles.order}>
      <Cover uri={e.coverUrl ?? null} title={e.title} style={styles.poster} size={56} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="label" weight="semibold" numberOfLines={2}>{e.title}</Text>
        <Text variant="caption" color={colors.muted} numberOfLines={1}>{when}</Text>
        {state.kind === 'sent' ? (
          <Text variant="caption" weight="semibold" color={colors.success} accessibilityLiveRegion="polite">
            Sent{state.to ? ` to ${state.to}` : ''} — check your inbox
          </Text>
        ) : state.kind === 'error' ? (
          <Text variant="caption" weight="semibold" color={colors.danger} accessibilityLiveRegion="polite">{state.message}</Text>
        ) : (
          <Text variant="caption" color={colors.muted} numberOfLines={1}>
            {n} {n === 1 ? 'ticket' : 'tickets'}{allowed && order.resendTo ? ` · to ${order.resendTo}` : ''}
          </Text>
        )}
      </View>
      {!allowed ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${e.title}: the organizer sends these tickets themselves. Learn more`}
          onPress={() => explainOff(order)} style={styles.off} hitSlop={4}>
          <Icon name="lock" size={14} color={colors.muted} strokeWidth={2} />
          <Text variant="caption" weight="semibold" color={colors.muted}>Organizer</Text>
        </Pressable>
      ) : state.kind === 'sent' ? (
        <View style={styles.sent} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon name="check" size={18} color={colors.white} strokeWidth={2.6} />
        </View>
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={`Email the tickets for ${e.title}`} accessibilityState={{ busy: state.kind === 'busy' }}
          disabled={state.kind === 'busy'} onPress={() => { void send(); }} style={styles.email}>
          {state.kind === 'busy' ? <ActivityIndicator color={colors.accent} size="small" />
            : (<><Icon name="send" size={15} color={colors.accent} strokeWidth={2.2} /><Text variant="small" weight="bold" color={colors.accent}>{state.kind === 'error' ? 'Retry' : 'Email'}</Text></>)}
        </Pressable>
      )}
    </View>
  );
}

function explainOff(order: Order) {
  showDialog({
    title: 'The organizer sends these',
    body: `The organizer of ${order.event?.title ?? 'this event'} handles its tickets themselves, so they can't be emailed from here. Your tickets are always in My Tickets.`,
    icon: 'lock',
    tone: 'neutral',
    actions: [
      { label: 'Open my ticket', style: 'default', onPress: () => router.push({ pathname: '/ticket/[orderId]', params: { orderId: order.orderId } }) },
      { label: 'OK', style: 'cancel' },
    ],
  });
}

/**
 * Tickets bought as a guest, or with another address. The server sends to
 * the address on each order only, skips events whose organizer turned
 * resends off, and answers the same whether anything matched — so this page
 * says "if there are tickets", never "we found them".
 */
function GuestLookup({ signedIn, defaultEmail }: { signedIn: boolean; defaultEmail: string }) {
  const [email, setEmail] = useState(signedIn ? '' : defaultEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function send() {
    const addr = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(addr)) { setError('Enter the email you booked with.'); return; }
    setBusy(true);
    setError(null);
    try {
      await resendTickets(addr);
      haptic.success();
      setSentTo(addr);
    } catch (err) {
      haptic.error();
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Section title={signedIn ? 'Booked with another email?' : 'Find your tickets'} />
      <View style={[styles.card, { paddingVertical: space.lg, gap: space.md }]}>
        {sentTo ? (
          <View style={styles.done} accessibilityLiveRegion="polite">
            <View style={styles.doneIcon}><Icon name="check" size={22} color={colors.white} strokeWidth={2.6} /></View>
            <Text variant="label" weight="bold" align="center">Check your inbox</Text>
            <Text variant="small" color={colors.muted} align="center">
              If there are tickets booked with {sentTo}, they are on their way. Events whose organizer sends tickets themselves are not included.
            </Text>
            <Button label="Use another email" variant="soft" size="sm" onPress={() => { setSentTo(null); setEmail(''); }} />
          </View>
        ) : (
          <>
            <Text variant="small" color={colors.muted}>
              {signedIn
                ? 'Tickets bought as a guest, or with an address that isn’t this account’s, are found by the email they were booked with.'
                : 'Booked without an account? Enter the email you booked with and we will send every ticket bought with it.'}
            </Text>
            <Field label="Email you booked with" icon="mail" value={email} onChangeText={(v) => { setEmail(v); setError(null); }}
              autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="you@example.com" error={error}
              returnKeyType="send" onSubmitEditing={() => { void send(); }} />
            <Button label="Send my tickets" icon="send" busy={busy} onPress={() => { void send(); }} />
          </>
        )}
      </View>
    </View>
  );
}

function HelpRow({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <View style={styles.help}>
      <View style={styles.helpIcon}><Icon name={icon} size={18} color={colors.text} strokeWidth={1.9} /></View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" weight="semibold">{title}</Text>
        <Text variant="small" color={colors.muted}>{body}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { alignItems: 'center', gap: space.sm, paddingTop: space.md },
  art: { width: 112, height: 96, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  envelope: { width: 92, height: 92, borderRadius: 28, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-6deg' }] },
  badge: { position: 'absolute', right: 2, bottom: 0, width: 40, height: 40, borderRadius: 20, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg },
  groupTitle: { marginBottom: space.sm, paddingLeft: space.xs },
  card: { paddingHorizontal: space.lg, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  line: { height: StyleSheet.hairlineWidth * 2, backgroundColor: colors.border },
  order: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  poster: { width: 56, height: 70, borderRadius: 10 },
  email: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, minWidth: 84, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.coral50 },
  off: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.bgSunken },
  sent: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  empty: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: 18, backgroundColor: colors.bgSunken },
  done: { alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  doneIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
  help: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md },
  helpIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center' },
});
