import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/client';
import { convertListing, deleteListing, listingStart, myListings, takeDownListing, withdrawListing } from '@/api/endpoints';
import type { Listing } from '@/api/types';
import { useToken } from '@/auth/session';
import { showDialog } from '@/lib/dialog';
import { stageWords, whenLabel } from '@/lib/listing';
import { Badge, Empty, Failed, Header, Section } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Icon } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, radius, space } from '@/ui/theme';

/**
 * YOUR EVENTS — what this account posted from the app (2026-12-05).
 *
 * Each listing with where it stands (draft, waiting for review, not approved
 * with the reviewer's reason, live, over) and what can be done from here:
 * continue or edit before it is live, withdraw, delete, take down. A live
 * listing is edited on the website, where changes to live events are
 * reviewed. Selling tickets starts on the website too.
 */
export default function HostHome() {
  const token = useToken();
  const qc = useQueryClient();
  const start = useQuery({ queryKey: ['listing-start'], queryFn: () => listingStart(token!), enabled: Boolean(token) });
  const list = useQuery({ queryKey: ['my-listings'], queryFn: () => myListings(token!), enabled: Boolean(token) });

  const refresh = () => { void start.refetch(); void list.refetch(); };
  const changed = () => { void qc.invalidateQueries({ queryKey: ['my-listings'] }); void qc.invalidateQueries({ queryKey: ['listing-start'] }); };

  if (!token) {
    return (
      <View style={styles.root}>
        <Header title="Post an event" />
        <Empty icon="calendarPlus" title="Sign in to post an event" body="Your events are kept on your account, and we email you when they go live."
          action="Sign In" onAction={() => router.push('/sign-in')} />
      </View>
    );
  }

  const items = list.data ?? [];
  const blocked = start.data?.canCreate && !start.data.canCreate.ok ? start.data.canCreate.message : null;
  const banned = start.data?.host?.banned;

  return (
    <View style={styles.root}>
      <Header title="Post an event" />
      <ScrollView
        contentContainerStyle={{ paddingBottom: space.xxl * 2 }}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={refresh} tintColor={colors.accent} />}
        showsVerticalScrollIndicator={false}
      >
        <Container style={{ gap: space.xxl }}>
          <View style={styles.hero}>
            <View style={styles.heroIcon}><Icon name="calendarPlus" size={30} color={colors.accent} /></View>
            <Text variant="heading" align="center" accessibilityRole="header">Share an event on Eventsli</Text>
            <Text variant="body" color={colors.muted} align="center">
              List a free event, a meetup or anything worth knowing about. It is shown for information only, and we check it before it appears.
            </Text>
            {banned ? (
              <Text variant="small" color={colors.danger} align="center">This host account is suspended. Contact support to appeal.</Text>
            ) : (
              <Button label="Post an event" icon="plus" onPress={() => router.push('/host/new')} disabled={Boolean(blocked) || start.isLoading} style={styles.cta} />
            )}
            {blocked ? <Text variant="small" color={colors.muted} align="center">{blocked}</Text> : null}
            <Pressable
              accessibilityRole="link"
              onPress={() => { if (start.data) void WebBrowser.openBrowserAsync(start.data.links.sellTickets); }}
              style={styles.sell}
            >
              <Icon name="ticket" size={18} color={colors.accent} />
              <Text variant="small" weight="semibold" color={colors.accent}>Selling tickets? Create the event on eventsli.com</Text>
            </Pressable>
          </View>

          <View>
            <Section title="Your events" />
            {list.isLoading ? (
              <View style={{ gap: space.sm }}><Skeleton height={104} round={18} /><Skeleton height={104} round={18} /></View>
            ) : list.isError ? (
              <Failed message={messageFor(list.error)} onRetry={refresh} />
            ) : items.length ? (
              <View style={{ gap: space.md }}>
                {items.map((l) => <ListingRow key={l.id} item={l} token={token} onChanged={changed} />)}
              </View>
            ) : (
              <Text variant="small" color={colors.muted}>Nothing posted yet. Events you post from the app show up here, with where each one stands.</Text>
            )}
          </View>

          {start.data ? (
            <View style={styles.rules}>
              <Text variant="overline" color={colors.muted}>GOOD TO KNOW</Text>
              <Rule icon="shield" text="Every event is checked by our team before it appears. Most are checked within a day." />
              <Rule icon="ban" text="Events built around alcohol, gambling, adult content or drugs are not allowed." />
              <Rule icon="list" text={`Up to ${start.data.limits.newPerDay} new events a day, ${start.data.limits.waiting} waiting for review and ${start.data.limits.live} live at once.`} />
              <Pressable accessibilityRole="link" onPress={() => { void WebBrowser.openBrowserAsync(start.data!.links.guidelines); }}>
                <Text variant="small" weight="semibold" color={colors.accent}>Read the content guidelines</Text>
              </Pressable>
            </View>
          ) : null}
        </Container>
      </ScrollView>
    </View>
  );
}

function Rule({ icon, text }: { icon: 'shield' | 'ban' | 'list'; text: string }) {
  return (
    <View style={styles.rule}>
      <Icon name={icon} size={18} color={colors.muted} />
      <Text variant="small" color={colors.text} style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

function ListingRow({ item, token, onChanged }: { item: Listing; token: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const words = stageWords(item.stage);
  const when = item.startLocal && item.endLocal ? whenLabel(item.startLocal, item.endLocal) : '';
  const place = [item.venueName, item.city].filter(Boolean).join(' · ');

  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (err) {
      showDialog({ title: 'That did not work', body: messageFor(err), icon: 'alert' });
    } finally {
      setBusy(false);
    }
  };

  /**
   * Sell tickets for this event (2026-12-05): the server makes a ticketed
   * copy, finished on the website (tickets, prices, payment) and always
   * reviewed. The listing stays live until that version is approved.
   */
  const sellTickets = () => showDialog({
    title: 'Sell tickets for this event?',
    body: 'We make a ticketed copy of it with the same details. You add tickets, prices and payment on the Eventsli website, then send it for review. Your listing stays live until the ticketed version is approved, then it replaces it.',
    icon: 'ticket',
    actions: [
      { label: 'Not now', style: 'cancel' },
      {
        label: 'Continue on the website',
        onPress: () => {
          void act(async () => {
            const made = await convertListing(token, item.id);
            await WebBrowser.openBrowserAsync(made.continueUrl);
          })();
        },
      },
    ],
  });

  const confirm = (title: string, body: string, label: string, fn: () => Promise<unknown>) => showDialog({
    title, body, icon: 'alert',
    actions: [{ label: 'Cancel', style: 'cancel' }, { label, style: 'destructive', onPress: () => { void act(fn)(); } }],
  });

  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Cover uri={item.coverUrl} title={item.title} style={styles.thumb} size={72} />
        <View style={{ flex: 1, gap: 4 }}>
          <Badge label={words.label} tone={words.tone} />
          <Text variant="label" weight="semibold" numberOfLines={2}>{item.title}</Text>
          {when ? <Text variant="caption" color={colors.muted} numberOfLines={1}>{when}</Text> : null}
          {place ? <Text variant="caption" color={colors.muted} numberOfLines={1}>{place}</Text> : null}
        </View>
      </View>

      {item.stage === 'declined' && item.rejectionReason ? (
        <View style={styles.reason}>
          <Text variant="caption" weight="semibold" color={colors.dangerStrong}>What the reviewer said</Text>
          <Text variant="small" color={colors.text}>{item.rejectionReason}</Text>
        </View>
      ) : (
        <Text variant="caption" color={colors.muted}>{words.body}</Text>
      )}

      <View style={styles.actions}>
        {item.stage === 'live' ? (
          <Button size="sm" variant="soft" label="View" icon="external" onPress={() => router.push(`/event/${item.slug}`)} />
        ) : null}
        {item.ticketDraft ? (
          <Button size="sm" variant="soft" icon="ticket" disabled={busy}
            label={item.ticketDraft.status === 'pending_review' ? 'Tickets: in review' : 'Finish tickets'}
            onPress={() => { void WebBrowser.openBrowserAsync(item.ticketDraft!.continueUrl); }} />
        ) : item.canSellTickets ? (
          <Button size="sm" variant="soft" icon="ticket" label="Sell tickets" disabled={busy} onPress={sellTickets} />
        ) : null}
        {item.canEdit ? (
          <Button size="sm" variant="soft" icon="pencil" label={item.stage === 'draft' ? 'Continue' : 'Edit'} disabled={busy}
            onPress={() => router.push({ pathname: '/host/new', params: { id: item.id } })} />
        ) : null}
        {item.stage === 'waiting' ? (
          <Button size="sm" variant="ghost" label="Withdraw" disabled={busy}
            onPress={() => confirm('Withdraw from review?', 'It goes back to your drafts. You can send it again later.', 'Withdraw', () => withdrawListing(token, item.id))} />
        ) : null}
        {item.canTakeDown ? (
          <Button size="sm" variant="ghost" label="Take down" disabled={busy}
            onPress={() => confirm('Take this event down?', 'It stops showing on Eventsli straight away.', 'Take down', () => takeDownListing(token, item.id))} />
        ) : null}
        {item.canDelete ? (
          <Button size="sm" variant="ghost" label="Delete" disabled={busy}
            onPress={() => confirm('Delete this event?', 'It is removed for good. This cannot be undone.', 'Delete', () => deleteListing(token, item.id))} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { alignItems: 'center', gap: space.sm, paddingTop: space.lg },
  heroIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  cta: { alignSelf: 'stretch', marginTop: space.md },
  sell: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.sm },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space.lg, gap: space.md },
  cardTop: { flexDirection: 'row', gap: space.md },
  thumb: { width: 72, height: 90, borderRadius: radius.md },
  reason: { backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: space.md, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  rules: { gap: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.bgSunken },
  rule: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
});
