import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { messageFor } from '@/api/client';
import { convertListing, deleteListing, listingStart, myListings, takeDownListing, withdrawListing } from '@/api/endpoints';
import type { Listing, ListingStage } from '@/api/types';
import { useToken } from '@/auth/session';
import { showDialog } from '@/lib/dialog';
import { stageWords, whenLabel } from '@/lib/listing';
import { Chip, Failed, Header, Section } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Cover } from '@/ui/Cover';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { Pressy, Skeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, gradients, radius, space } from '@/ui/theme';

/**
 * POST AN EVENT — the start of hosting, and YOUR EVENTS (2026-12-05; redone
 * the same day, owner: "professional and exciting, easy and rewarding to
 * finish").
 *
 *   the invitation   night-and-coral card: what it is, "Post an event", and
 *                    three steps (details → place & time → we check it)
 *   your events      a chip per state with its count (In review, Live, Not
 *                    approved, Drafts) and a card each: the state in colour
 *                    with what it means, then the one next thing to do
 *   good to know     the rules: every event checked, what is not allowed,
 *                    the daily limits, the guidelines
 *
 * Every rule stays the server's: what can be edited, withdrawn, taken down,
 * deleted or sold (Listing.can*), the limits (canCreate), a suspended host.
 * A live listing is edited on the website, where changes are reviewed.
 */
type Look = { label: string; icon: IconName; fg: string; bg: string };

const LOOK: Record<ListingStage, Look> = {
  draft: { label: 'Draft', icon: 'pencil', fg: colors.muted, bg: colors.bgSunken },
  waiting: { label: 'In review', icon: 'clock', fg: colors.warning, bg: colors.warningSoft },
  declined: { label: 'Not approved', icon: 'alert', fg: colors.dangerStrong, bg: colors.dangerSoft },
  live: { label: 'Live', icon: 'check', fg: colors.success, bg: colors.successSoft },
  over: { label: 'Ended', icon: 'calendar', fg: colors.muted, bg: colors.bgSunken },
  removed: { label: 'Taken down', icon: 'archive', fg: colors.muted, bg: colors.bgSunken },
  suspended: { label: 'Suspended', icon: 'ban', fg: colors.white, bg: colors.night },
  moved: { label: 'Now selling tickets', icon: 'ticket', fg: colors.success, bg: colors.successSoft },
};

type Tab = 'all' | 'waiting' | 'live' | 'declined' | 'draft';
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'waiting', label: 'In review' }, { key: 'live', label: 'Live' },
  { key: 'declined', label: 'Not approved' }, { key: 'draft', label: 'Drafts' },
];
// What needs the host first: something to fix, then drafts, then the rest.
const ORDER: ListingStage[] = ['declined', 'draft', 'waiting', 'live', 'moved', 'over', 'removed', 'suspended'];

export default function HostHome() {
  const token = useToken();
  const qc = useQueryClient();
  const start = useQuery({ queryKey: ['listing-start'], queryFn: () => listingStart(token!), enabled: Boolean(token) });
  const list = useQuery({ queryKey: ['my-listings'], queryFn: () => myListings(token!), enabled: Boolean(token) });
  const [tab, setTab] = useState<Tab>('all');

  const refresh = () => { void start.refetch(); void list.refetch(); };
  const changed = () => { void qc.invalidateQueries({ queryKey: ['my-listings'] }); void qc.invalidateQueries({ queryKey: ['listing-start'] }); };

  const items = useMemo(() => [...(list.data ?? [])].sort((a, b) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage)), [list.data]);
  const count = (t: Tab) => (t === 'all' ? items.length : items.filter((l) => l.stage === t).length);
  const shown = tab === 'all' ? items : items.filter((l) => l.stage === tab);

  if (!token) {
    return (
      <View style={styles.root}>
        <Header title="Post an event" />
        <ScrollView contentContainerStyle={{ paddingBottom: space.xxl * 2 }} showsVerticalScrollIndicator={false}>
          <Container style={{ gap: space.xl, paddingTop: space.md }}>
            <Invite onPost={() => router.push('/sign-in')} cta="Sign in to post an event" />
            <HowItWorks />
          </Container>
        </ScrollView>
      </View>
    );
  }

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
        <Container style={{ gap: space.xl, paddingTop: space.md }}>
          <Invite
            onPost={() => router.push('/host/new')}
            cta={items.length ? 'Post another event' : 'Post an event'}
            disabled={Boolean(blocked) || Boolean(banned) || start.isLoading}
            note={banned ? 'This host account is suspended. Contact support to appeal.' : blocked}
            stats={start.data && items.length ? start.data.counts : null}
          />

          {!items.length && !list.isLoading ? <HowItWorks /> : null}

          <View>
            <Section title="Your events" />
            {list.isLoading ? (
              <View style={{ gap: space.md }}><Skeleton height={170} round={20} /><Skeleton height={170} round={20} /></View>
            ) : list.isError ? (
              <Failed message={messageFor(list.error)} onRetry={refresh} />
            ) : items.length ? (
              <>
                {/* A chip per state that has something in it, with the count. */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} style={{ marginBottom: space.md }}>
                  {TABS.filter((t) => t.key === 'all' || count(t.key) > 0).map((t) => (
                    <Chip key={t.key} label={`${t.label} · ${count(t.key)}`} active={tab === t.key} onPress={() => setTab(t.key)} />
                  ))}
                </ScrollView>
                <View style={{ gap: space.md }}>
                  {shown.map((l, i) => (
                    <Animated.View key={l.id} entering={FadeInDown.delay(Math.min(i, 5) * 50).duration(260)}>
                      <ListingCard item={l} token={token} onChanged={changed} />
                    </Animated.View>
                  ))}
                </View>
              </>
            ) : (
              <View style={styles.none}>
                <View style={styles.noneIcon}><Icon name="calendarPlus" size={26} color={colors.accent} /></View>
                <Text variant="label" weight="bold" align="center">No events yet</Text>
                <Text variant="small" color={colors.muted} align="center">Events you post show up here, with where each one stands: in review, live or needing a change.</Text>
              </View>
            )}
          </View>

          {start.data ? (
            <View style={styles.rules}>
              <Text variant="overline" color={colors.muted}>GOOD TO KNOW</Text>
              <Rule icon="shield" text="Every event is checked by our team before it appears. Most are checked within a day." />
              <Rule icon="ban" text="Events built around alcohol, gambling, adult content or drugs are not allowed." />
              <Rule icon="list" text={`Up to ${start.data.limits.newPerDay} new events a day, ${start.data.limits.waiting} waiting for review and ${start.data.limits.live} live at once.`} />
              <Pressable accessibilityRole="link" onPress={() => { void WebBrowser.openBrowserAsync(start.data!.links.guidelines); }} style={styles.ruleLink}>
                <Text variant="small" weight="semibold" color={colors.accent}>Read the content guidelines</Text>
                <Icon name="external" size={15} color={colors.accent} />
              </Pressable>
            </View>
          ) : null}

          {start.data ? (
            <Pressy accessibilityRole="link" accessibilityLabel="Selling tickets? Create the event on eventsli.com" scale={0.98}
              onPress={() => { void WebBrowser.openBrowserAsync(start.data!.links.sellTickets); }} style={styles.sell}>
              <View style={styles.sellIcon}><Icon name="ticket" size={20} color={colors.onHighlight} /></View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="label" weight="bold">Selling tickets?</Text>
                <Text variant="small" color={colors.muted}>Tickets, seats and payouts are set up on eventsli.com.</Text>
              </View>
              <Icon name="external" size={18} color={colors.subtle} />
            </Pressy>
          ) : null}
        </Container>
      </ScrollView>
    </View>
  );
}

/** The invitation at the top: what it is and the one big button. */
function Invite({ onPost, cta, disabled = false, note, stats }: {
  onPost: () => void; cta: string; disabled?: boolean; note?: string | null;
  stats?: { newToday: number; waiting: number; live: number } | null;
}) {
  return (
    <View style={styles.invite}>
      <LinearGradient colors={[...gradients.night]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.glow} pointerEvents="none" />
      <View style={styles.inviteBadge}>
        <Icon name="sparkle" size={14} color={colors.onHighlight} />
        <Text style={styles.inviteBadgeText}>FREE TO POST</Text>
      </View>
      <Text style={styles.inviteTitle} accessibilityRole="header">Put your event on Eventsli</Text>
      <Text style={styles.inviteBody}>
        A meetup, a free night, a community gathering — share it with people looking for something to do.
      </Text>
      {stats ? (
        <View style={styles.stats}>
          <Stat n={stats.live} label="Live" />
          <View style={styles.statLine} />
          <Stat n={stats.waiting} label="In review" />
          <View style={styles.statLine} />
          <Stat n={stats.newToday} label="Posted today" />
        </View>
      ) : null}
      <Button label={cta} icon="plus" variant="highlight" onPress={onPost} disabled={disabled} style={{ marginTop: space.md }} />
      {note ? <Text style={styles.inviteNote}>{note}</Text> : null}
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }} accessible accessibilityLabel={`${n} ${label}`}>
      <Text style={styles.statN}>{n}</Text>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** Three steps, so the first post feels short. */
function HowItWorks() {
  const steps: { icon: IconName; title: string; body: string }[] = [
    { icon: 'pencil', title: 'Tell us about it', body: 'The name, what it is and a poster.' },
    { icon: 'pin', title: 'Where and when', body: 'Search the venue, pick the dates.' },
    { icon: 'shield', title: 'We check it', body: 'Usually within a day. We email you when it’s live.' },
  ];
  return (
    <View style={styles.how}>
      <Text variant="overline" color={colors.muted}>HOW IT WORKS</Text>
      {steps.map((s, i) => (
        <View key={s.title} style={styles.howRow}>
          <View style={styles.howRail}>
            <View style={styles.howIcon}><Icon name={s.icon} size={18} color={colors.accent} strokeWidth={2.2} /></View>
            {i < steps.length - 1 ? <View style={styles.howLine} /> : null}
          </View>
          <View style={{ flex: 1, gap: 2, paddingBottom: i < steps.length - 1 ? space.lg : 0 }}>
            <Text variant="label" weight="bold">{i + 1}. {s.title}</Text>
            <Text variant="small" color={colors.muted}>{s.body}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Rule({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.rule}>
      <View style={styles.ruleIcon}><Icon name={icon} size={16} color={colors.text} /></View>
      <Text variant="small" color={colors.text} style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

function ListingCard({ item, token, onChanged }: { item: Listing; token: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const words = stageWords(item.stage);
  const look = LOOK[item.stage] ?? LOOK.draft;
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

  const edit = () => router.push({ pathname: '/host/new', params: { id: item.id } });

  // THE one next thing, big; everything else quieter underneath.
  const primary = item.stage === 'declined' && item.canEdit
    ? <Button label="Fix and send again" icon="pencil" onPress={edit} disabled={busy} oneLine />
    : item.stage === 'draft' && item.canEdit
      ? <Button label="Continue" iconRight="arrow" onPress={edit} disabled={busy} oneLine />
      : item.stage === 'live'
        ? <Button label="View event" variant="dark" icon="eye" onPress={() => router.push(`/event/${item.slug}`)} oneLine />
        : null;

  const more: ReactNode[] = [];
  if (item.ticketDraft) {
    more.push(<Button key="td" size="sm" variant="soft" icon="ticket" disabled={busy} oneLine
      label={item.ticketDraft.status === 'pending_review' ? 'Tickets: in review' : 'Finish tickets'}
      onPress={() => { void WebBrowser.openBrowserAsync(item.ticketDraft!.continueUrl); }} />);
  } else if (item.canSellTickets) {
    more.push(<Button key="sell" size="sm" variant="soft" icon="ticket" label="Sell tickets" disabled={busy} onPress={sellTickets} oneLine />);
  }
  if (item.canEdit && item.stage !== 'declined' && item.stage !== 'draft') {
    more.push(<Button key="edit" size="sm" variant="soft" icon="pencil" label="Edit" disabled={busy} onPress={edit} oneLine />);
  }
  if (item.stage === 'waiting') {
    more.push(<Button key="wd" size="sm" variant="ghost" label="Withdraw" disabled={busy} oneLine
      onPress={() => confirm('Withdraw from review?', 'It goes back to your drafts. You can send it again later.', 'Withdraw', () => withdrawListing(token, item.id))} />);
  }
  if (item.canTakeDown) {
    more.push(<Button key="down" size="sm" variant="ghost" label="Take down" disabled={busy} oneLine
      onPress={() => confirm('Take this event down?', 'It stops showing on Eventsli straight away.', 'Take down', () => takeDownListing(token, item.id))} />);
  }
  if (item.canDelete) {
    more.push(<Button key="del" size="sm" variant="ghost" label="Delete" disabled={busy} oneLine
      onPress={() => confirm('Delete this event?', 'It is removed for good. This cannot be undone.', 'Delete', () => deleteListing(token, item.id))} />);
  }

  return (
    <View style={[styles.card, item.stage === 'declined' && { borderColor: colors.coral200 }]}>
      <View style={styles.cardTop}>
        <Cover uri={item.coverUrl} title={item.title} style={styles.thumb} size={84} />
        <View style={{ flex: 1, gap: 6 }}>
          <View style={[styles.state, { backgroundColor: look.bg }]}>
            <Icon name={look.icon} size={13} color={look.fg} strokeWidth={2.4} />
            <Text style={[styles.stateText, { color: look.fg }]}>{look.label}</Text>
          </View>
          <Text variant="label" weight="bold" numberOfLines={2}>{item.title}</Text>
          {when ? (
            <View style={styles.meta}>
              <Icon name="calendar" size={13} color={colors.subtle} />
              <Text variant="caption" color={colors.muted} numberOfLines={1} style={{ flex: 1 }}>{when}</Text>
            </View>
          ) : null}
          {place ? (
            <View style={styles.meta}>
              <Icon name="pin" size={13} color={colors.subtle} />
              <Text variant="caption" color={colors.muted} numberOfLines={1} style={{ flex: 1 }}>{place}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {item.stage === 'declined' && item.rejectionReason ? (
        <View style={styles.reason}>
          <Text variant="caption" weight="bold" color={colors.dangerStrong}>WHAT TO CHANGE</Text>
          <Text variant="small" color={colors.text}>{item.rejectionReason}</Text>
        </View>
      ) : item.stage === 'waiting' ? (
        <ReviewTrack />
      ) : (
        <Text variant="small" color={colors.muted}>{words.body}</Text>
      )}

      {primary}
      {more.length ? <View style={styles.more}>{more}</View> : null}
    </View>
  );
}

/** Sent → in review → live, for a listing waiting on us. */
function ReviewTrack() {
  const steps = ['Sent', 'In review', 'Live'];
  return (
    <View style={styles.track} accessible accessibilityLabel="Sent. In review now, usually within a day. We email you when it is live.">
      <View style={styles.trackRow}>
        {steps.map((s, i) => (
          <View key={s} style={styles.trackStep}>
            <View style={[styles.trackDot, i === 0 && styles.trackDone, i === 1 && styles.trackNow]}>
              {i === 0 ? <Icon name="tick" size={11} color={colors.white} strokeWidth={3} /> : null}
            </View>
            <Text variant="caption" weight={i === 1 ? 'bold' : 'semibold'} color={i === 2 ? colors.subtle : colors.text}>{s}</Text>
            {i < steps.length - 1 ? <View style={[styles.trackLine, i === 0 && { backgroundColor: colors.success }]} /> : null}
          </View>
        ))}
      </View>
      <Text variant="caption" color={colors.muted}>Usually checked within a day. We’ll email you when it’s live.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },

  invite: { borderRadius: 26, overflow: 'hidden', padding: space.xl, gap: space.sm },
  glow: { position: 'absolute', right: -60, top: -60, width: 200, height: 200, borderRadius: 100, backgroundColor: 'rgba(255,65,75,0.35)' },
  inviteBadge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: colors.highlight },
  inviteBadgeText: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.8, color: colors.onHighlight },
  inviteTitle: { fontFamily: fonts.displayBlack, fontSize: 27, lineHeight: 32, letterSpacing: -0.6, color: colors.white, marginTop: space.xs },
  inviteBody: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: 'rgba(255,255,255,0.85)' },
  inviteNote: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.sun200, textAlign: 'center' },
  stats: { flexDirection: 'row', alignItems: 'center', marginTop: space.sm, paddingVertical: space.md, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)' },
  statLine: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.25)' },
  statN: { fontFamily: fonts.displayBlack, fontSize: 22, lineHeight: 26, color: colors.white },
  statLabel: { fontFamily: fonts.medium, fontSize: 12, color: 'rgba(255,255,255,0.75)' },

  how: { gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  howRow: { flexDirection: 'row', gap: space.md },
  howRail: { alignItems: 'center', width: 38 },
  howIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  howLine: { flex: 1, width: 2, marginTop: 4, backgroundColor: colors.coral100 },

  tabs: { gap: space.sm },
  none: { alignItems: 'center', gap: space.xs, padding: space.xl, borderRadius: radius.lg, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.borderStrong },
  noneIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },

  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.border, padding: space.lg, gap: space.md, shadowColor: '#111018', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  cardTop: { flexDirection: 'row', gap: space.md },
  thumb: { width: 84, height: 105, borderRadius: 14 },
  state: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  stateText: { fontFamily: fonts.bold, fontSize: 12 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reason: { backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: space.md, gap: 4 },
  more: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },

  track: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.warningSoft },
  trackRow: { flexDirection: 'row', alignItems: 'center' },
  trackStep: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  trackDot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.borderStrong, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  trackDone: { backgroundColor: colors.success, borderColor: colors.success },
  trackNow: { borderColor: colors.warning, borderWidth: 5 },
  trackLine: { flex: 1, height: 2, marginRight: 6, backgroundColor: colors.borderStrong },

  rules: { gap: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.bgSunken },
  rule: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  ruleIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  ruleLink: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  sell: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  sellIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
});
