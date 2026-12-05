import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import { cancelOffline, markOfflineSent, offlinePayment } from '@/api/endpoints';
import { useToken } from '@/auth/session';
import { showDialog } from '@/lib/dialog';
import { eventDay, eventTime, listedTime, money } from '@/lib/format';
import { useOfflinePayments } from '@/lib/offlinePayments';
import { Card, Empty, Failed, Header } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

const SITE = 'https://eventsli.com';

/**
 * PAY THE ORGANIZER (2026-12-04, owner: "how can I buy manual?!"). The app's
 * copy of the website's /checkout/offline/[id]: the seats are reserved; this
 * says how much, to whom and how (the organizer's own instructions), the
 * reference to write in the payment note, and by when. Then "I've sent the
 * payment", which tells the organizer to check. The tickets are issued when
 * the organizer confirms — this page follows the status every 30 seconds.
 *
 * A receipt photo is uploaded on the website's copy of this page (the app
 * has no file picker in this version), opened in the in-app browser.
 */
export default function OfflinePay() {
  const { id, token: accessToken, fresh } = useLocalSearchParams<{ id: string; token: string; fresh?: string }>();
  const insets = useSafeAreaInsets();
  const signedIn = Boolean(useToken());
  const qc = useQueryClient();
  const key = ['offline-payment', id];

  const q = useQuery({
    queryKey: key,
    queryFn: () => offlinePayment(id, accessToken),
    enabled: Boolean(id && accessToken),
    refetchInterval: (query) => (query.state.data?.status === 'awaiting' ? 30_000 : false),
  });
  const p = q.data;

  // Settled one way or the other: the "Awaiting payment" shortcut goes.
  useEffect(() => {
    if (p && p.status !== 'awaiting') void useOfflinePayments.getState().remove(p.id);
  }, [p]);

  const sent = useMutation({
    mutationFn: () => markOfflineSent(id, accessToken),
    onSuccess: (r) => { haptic.success(); qc.setQueryData(key, r); },
    onError: (err) => { haptic.error(); showDialog({ title: 'Not sent', body: messageFor(err), icon: 'alert' }); },
  });
  const cancel = useMutation({
    mutationFn: () => cancelOffline(id, accessToken),
    onSuccess: (r) => { qc.setQueryData(key, r); void useOfflinePayments.getState().remove(id); },
    onError: (err) => { haptic.error(); showDialog({ title: 'Not cancelled', body: messageFor(err), icon: 'alert' }); },
  });

  const webPage = () => { void WebBrowser.openBrowserAsync(`${SITE}/checkout/offline/${id}?token=${encodeURIComponent(accessToken)}`); };

  if (q.isLoading) {
    return (
      <View style={styles.root}>
        <Header title="Pay the organizer" />
        <Container style={{ gap: space.lg, paddingTop: space.md }}><Skeleton height={180} round={20} /><Skeleton height={140} round={18} /></Container>
      </View>
    );
  }
  if (!p) {
    return (
      <View style={styles.root}>
        <Header title="Pay the organizer" />
        <Failed message={q.error ? messageFor(q.error) : 'This payment page could not be opened.'} onRetry={() => { void q.refetch(); }} />
      </View>
    );
  }

  const amount = money(p.amountCents, p.currency);
  const tz = p.event?.timezone ?? null;
  const due = [eventDay(p.dueAt, tz), eventTime(p.dueAt, tz)].filter(Boolean).join(' · ');
  const org = p.organizer?.name || 'the organizer';
  const when = p.event ? [eventDay(p.event.startsAt, tz), listedTime(p.event.startsAt, tz)].filter(Boolean).join(' · ') : '';

  if (p.status === 'paid') {
    return (
      <View style={styles.root}>
        <Header title="Pay the organizer" />
        <Empty
          icon="tick"
          title="Payment confirmed"
          body={`${org} confirmed your payment of ${amount}. Your tickets ${signedIn ? 'are in My Tickets and' : 'are'} on their way to your email.`}
          action={signedIn ? 'See my tickets' : 'Back to Home'}
          onAction={() => router.replace(signedIn ? '/(tabs)/tickets' : '/(tabs)')}
        />
      </View>
    );
  }
  if (p.status !== 'awaiting') {
    const words: Record<string, string> = {
      expired: `It was not confirmed by ${due}, so the seats went back on sale.`,
      cancelled: 'You cancelled this reservation. The seats went back on sale.',
      voided: `${org} cancelled this reservation.`,
      refunded: `${org} refunded this payment.`,
    };
    return (
      <View style={styles.root}>
        <Header title="Pay the organizer" />
        <Empty
          icon="clock"
          title={p.status === 'cancelled' ? 'Reservation cancelled' : p.status === 'expired' ? 'Reservation ended' : 'Reservation closed'}
          body={words[p.status] ?? 'This reservation is closed.'}
          action={p.event?.slug ? 'Back to the event' : 'Back to Home'}
          onAction={() => (p.event?.slug ? router.replace({ pathname: '/event/[slug]', params: { slug: p.event.slug } }) : router.replace('/(tabs)'))}
        />
      </View>
    );
  }

  const confirmCancel = () => showDialog({
    title: 'Cancel this reservation?',
    body: 'Your seats go back on sale. If you already sent money, ask the organizer to return it.',
    icon: 'alert',
    actions: [
      { label: 'Cancel reservation', style: 'destructive', onPress: () => cancel.mutate() },
      { label: 'Keep it', style: 'cancel' },
    ],
  });

  return (
    <View style={styles.root}>
      <Header title="Pay the organizer" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }} showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.lg, paddingTop: space.sm }}>
          {/* The seats are safe; the money is what is left. */}
          <LinearGradient colors={[colors.night, '#3a1420']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
            <View style={styles.pill}>
              <View style={[styles.dot, p.sentAt && { backgroundColor: colors.highlight }]} />
              <Text variant="caption" weight="bold" color={colors.white}>
                {p.sentAt ? `WAITING FOR ${org.toUpperCase()} TO CONFIRM` : fresh ? 'SEATS RESERVED · AWAITING YOUR PAYMENT' : 'AWAITING YOUR PAYMENT'}
              </Text>
            </View>
            <Text style={styles.amount} color={colors.white}>{amount}</Text>
            {p.event ? (
              <View style={{ gap: 2 }}>
                <Text variant="label" weight="semibold" color={colors.white} numberOfLines={2}>{p.event.title}</Text>
                {when ? <Text variant="small" color={colors.onDarkMuted}>{when}</Text> : null}
              </View>
            ) : null}
            <View style={styles.dueRow}>
              <Icon name="clock" size={16} color={colors.onDark} />
              <Text variant="small" weight="semibold" color={colors.onDark} style={{ flex: 1 }}>Pay by {due}</Text>
            </View>
          </LinearGradient>

          {p.sentAt ? (
            <Card style={{ gap: space.sm }}>
              <Text variant="label" weight="bold">You said the payment is sent</Text>
              <Text variant="small" color={colors.muted}>{org} will check and confirm it. Your tickets are issued then — here, in your email{signedIn ? ' and in My Tickets' : ''}.</Text>
              <Row label="Reference" value={p.reference} />
              <Row label="Paying with" value={p.method.label ?? ''} />
              {p.proofRequired && !p.proof ? (
                <View style={{ gap: space.sm, paddingTop: space.sm }}>
                  <Text variant="small" weight="semibold" color={colors.warning}>{org} needs a photo or screenshot of your receipt.</Text>
                  <Button label="Upload receipt" icon="external" variant="soft" size="sm" onPress={webPage} />
                </View>
              ) : null}
            </Card>
          ) : (
            <>
              <Step n={1} icon="cash" title={`Send ${amount}${p.method.label ? ` with ${p.method.label}` : ''}`}>
                {p.method.instructions ? (
                  <View style={styles.box}>
                    <Text variant="body" selectable>{p.method.instructions}</Text>
                  </View>
                ) : <Text variant="small" color={colors.muted}>{org} will send you the payment details by email.</Text>}
                {p.method.instructions ? (
                  <Button label="Share or copy details" icon="share" variant="soft" size="sm"
                    onPress={() => { void Share.share({ message: `${p.method.instructions}\n\nAmount: ${amount}\nReference: ${p.reference}` }); }} />
                ) : null}
              </Step>

              <Step n={2} icon="receipt" title="Write this reference in the payment note">
                <View style={[styles.box, styles.refBox]}>
                  <Text style={styles.ref} selectable>{p.reference}</Text>
                </View>
                <Text variant="caption" color={colors.muted}>It tells {org} the money is for your seats. Press and hold to copy.</Text>
              </Step>

              <Step n={3} icon="image" title={p.proofRequired ? 'Upload your receipt (required)' : 'Upload your receipt (optional)'}>
                {p.proof ? (
                  <View style={styles.doneRow}><Icon name="tick" size={18} color={colors.success} /><Text variant="small" weight="semibold" color={colors.success}>Receipt received</Text></View>
                ) : (
                  <>
                    <Text variant="small" color={colors.muted}>A screenshot or photo of the transfer helps {org} confirm faster.</Text>
                    <Button label="Upload receipt" icon="external" variant="soft" size="sm" onPress={webPage} />
                  </>
                )}
              </Step>
            </>
          )}

          <Text variant="caption" color={colors.muted} align="center">
            Not confirmed by {due}? The reservation ends and the seats go back on sale. Eventsli never takes this payment.
          </Text>
        </Container>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: insets.bottom + space.md }]}>
        <Container style={{ gap: space.sm }}>
          {!p.sentAt ? (
            <Button label="I’ve sent the payment" icon="tick" onPress={() => { haptic.select(); sent.mutate(); }} busy={sent.isPending} />
          ) : null}
          {!p.sentAt ? (
            <Button label="Cancel reservation" variant="ghost" size="sm" onPress={confirmCancel} busy={cancel.isPending} />
          ) : (
            <Button label={signedIn ? 'Go to My Tickets' : 'Back to Home'} variant="soft" onPress={() => router.replace(signedIn ? '/(tabs)/tickets' : '/(tabs)')} />
          )}
        </Container>
      </View>
    </View>
  );
}

function Step({ n, icon, title, children }: { n: number; icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <Card style={{ gap: space.md }}>
      <View style={styles.stepHead}>
        <View style={styles.stepNum}><Text variant="caption" weight="bold" color={colors.onHighlight}>{n}</Text></View>
        <Text variant="label" weight="bold" style={{ flex: 1 }}>{title}</Text>
        <Icon name={icon} size={20} color={colors.muted} />
      </View>
      {children}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text variant="small" color={colors.muted}>{label}</Text>
      <Text variant="small" weight="semibold" selectable>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { borderRadius: 20, padding: space.lg, gap: space.md, overflow: 'hidden' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral300 },
  amount: { fontFamily: fonts.bold, fontSize: 40, lineHeight: 46, letterSpacing: -0.5 },
  dueRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.15)' },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  box: { padding: space.md, borderRadius: 14, backgroundColor: colors.bgSunken },
  refBox: { alignItems: 'center' },
  ref: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 32, letterSpacing: 2 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border },
  bar: { paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.white },
});
