import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/client';
import { markNotificationsRead, notificationSettings, notifications, saveNotificationSettings } from '@/api/endpoints';
import type { AppNotification } from '@/api/types';
import { useToken } from '@/auth/session';
import { ago } from '@/lib/format';
import { imageUrl } from '@/lib/images';
import { openTap } from '@/lib/notificationActions';
import { Empty, Failed, Header } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon, type IconName } from '@/ui/Icon';
import { Container, useLayout } from '@/ui/layout';
import { Mark } from '@/ui/Logo';
import { RowSkeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

const ICON: Record<AppNotification['kind'], IconName> = {
  tickets_issued: 'ticket',
  ticket_received: 'send',
  event_reminder: 'bell',
  event_cancelled: 'alert',
  event_moved: 'calendar',
  welcome: 'sparkle',
  // Written by hand by Eventsli or an organizer (2026-12-02).
  broadcast: 'bell',
  offer: 'gift',
};

/**
 * NEWS & OFFERS, asked where people read notifications (2026-12-02): a card
 * above the list while the person has not said yes. Its words are the consent
 * (Apple 4.5.4); Settings turns it off again. Gone once they say yes.
 */
function OffersCard({ token }: { token: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notification-settings'], queryFn: () => notificationSettings(token), staleTime: 60_000 });
  const save = useMutation({
    mutationFn: () => saveNotificationSettings(token, true),
    onSuccess: (r) => { qc.setQueryData(['notification-settings'], (old: object | undefined) => ({ ...(old || {}), offers: r.offers })); },
  });
  if (q.isLoading || q.isError || q.data?.offers) return null;
  // A failed yes is said on the card itself (review, 2026-12-02).
  const failedNote = save.isError ? `${messageFor(save.error)} Try again.` : null;
  // Compact and quiet (2026-12-02): the big pink block pushed the person's
  // own notifications down. The consent words stay whole.
  return (
    <View style={styles.offers}>
      <View style={styles.offersIcon}><Icon name="gift" size={18} color={colors.accent} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" weight="semibold">News & offers</Text>
        <Text variant="caption" color={colors.muted}>Get notifications about new events and offers from Eventsli and organizers. Turn off any time in Settings.</Text>
        {failedNote ? <Text variant="caption" color={colors.danger} accessibilityLiveRegion="polite">{failedNote}</Text> : null}
      </View>
      <Button label="Turn on" size="sm" variant="soft" onPress={() => save.mutate()} busy={save.isPending} />
    </View>
  );
}

/**
 * Notifications — the mockup's frame: a round picture, the title in bold,
 * the message, how long ago, and a red dot while unread. Opening the screen
 * marks everything read after a moment, long enough for the dots to be seen.
 * A tap opens what the notice is about.
 */
export default function Notifications() {
  const token = useToken();
  const qc = useQueryClient();
  const { gutter } = useLayout();
  const q = useQuery({
    queryKey: ['notifications', 'list'],
    queryFn: () => notifications(token as string).then((r) => r.data),
    enabled: Boolean(token),
    staleTime: 30_000,
  });
  const read = useMutation({
    mutationFn: () => markNotificationsRead(token as string, { all: true }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); },
  });

  const anyUnread = (q.data ?? []).some((n) => !n.read);
  // "New" (unread) above "Earlier", each under its own small heading
  // (2026-12-02). Read state is the one from when the list loaded, so the
  // groups do not jump when everything is marked read a moment later.
  const [firstUnread] = useState(() => new Set<string>());
  if (q.data && !firstUnread.size) for (const n of q.data) if (!n.read) firstUnread.add(n.id);
  type Item = { kind: 'head'; label: string } | { kind: 'note'; n: AppNotification; fresh: boolean };
  const fresh = (q.data ?? []).filter((n) => firstUnread.has(n.id));
  const older = (q.data ?? []).filter((n) => !firstUnread.has(n.id));
  const items: Item[] = [
    ...(fresh.length ? [{ kind: 'head' as const, label: 'NEW' }] : []),
    ...fresh.map((n) => ({ kind: 'note' as const, n, fresh: true })),
    ...(older.length && fresh.length ? [{ kind: 'head' as const, label: 'EARLIER' }] : []),
    ...older.map((n) => ({ kind: 'note' as const, n, fresh: false })),
  ];
  useEffect(() => {
    if (!anyUnread) return undefined;
    const t = setTimeout(() => read.mutate(), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyUnread]);

  // The same rule as a lock-screen tap (lib/notificationActions.ts), reported as opened.
  const open = (n: AppNotification) => {
    if (n.kind === 'event_reminder' && !n.orderId) {
      // A reminder without its order opens the event, as it always has.
      openTap({ notificationId: n.id, kind: 'event', eventSlug: n.eventSlug }, 'none');
      return;
    }
    openTap({
      notificationId: n.id, kind: n.kind, action: n.action?.type ?? null, eventSlug: n.eventSlug,
      organizerSlug: n.action?.organizerSlug ?? null, url: n.action?.url ?? null, orderId: n.orderId,
    }, 'none');
  };

  return (
    <View style={styles.root}>
      <Header title="Notifications" />
      {!token ? (
        <Empty icon="bell" title="Sign in for updates" body="Reminders, ticket confirmations, and news about events you saved." action="Sign In" onAction={() => router.push('/sign-in')} />
      ) : q.isLoading ? (
        <Container>{[0, 1, 2, 3].map((i) => <RowSkeleton key={i} />)}</Container>
      ) : q.isError ? (
        <Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => (it.kind === 'head' ? `h-${it.label}` : it.n.id)}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: space.xxl, paddingHorizontal: gutter, gap: space.sm }}
          refreshControl={<RefreshControl tintColor={colors.accent} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
          ListHeaderComponent={token ? <OffersCard token={token} /> : undefined}
          renderItem={({ item: it }) => {
            if (it.kind === 'head') return <Text variant="overline" color={colors.muted} style={styles.group} accessibilityRole="header">{it.label}</Text>;
            const item = it.n;
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={`${it.fresh ? 'New. ' : ''}${item.title}. ${item.body}. ${ago(item.createdAt)}`}
                onPress={() => open(item)} style={({ pressed }) => [styles.row, it.fresh && styles.rowNew, pressed && { opacity: 0.6 }]}>
                <View style={styles.icon}>
                  {item.kind === 'welcome' ? <Mark size={22} />
                    : item.coverUrl ? <Image source={{ uri: imageUrl(item.coverUrl, 44) ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
                      : <Icon name={ICON[item.kind] ?? 'bell'} size={20} color={colors.accent} />}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.titleRow}>
                    <Text variant="label" weight="semibold" numberOfLines={2} style={{ flex: 1 }}>{item.title}</Text>
                    <Text variant="caption" color={colors.muted}>{ago(item.createdAt)}</Text>
                  </View>
                  <Text variant="small" color={colors.muted} numberOfLines={3}>{item.body}</Text>
                </View>
                {it.fresh ? <View style={styles.dot} /> : null}
              </Pressable>
            );
          }}
          ListEmptyComponent={<Empty icon="bell" title="All quiet" body="Ticket confirmations and reminders will appear here." />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  offers: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, marginTop: space.sm, marginBottom: space.sm, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  offersIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  root: { flex: 1, backgroundColor: colors.bg },
  group: { marginTop: space.md, marginLeft: space.xs },
  // Each notice a soft card; the new ones tinted, so "unread" is more than a dot.
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, padding: space.md, borderRadius: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  rowNew: { backgroundColor: colors.coral50, borderColor: colors.coral50 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, marginTop: 7 },
});
