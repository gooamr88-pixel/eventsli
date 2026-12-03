import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageFor } from '@/api/client';
import { savedEvents } from '@/api/endpoints';
import { useToken } from '@/auth/session';
import { useSaved } from '@/hooks/useSaved';
import { Empty, Failed, ScreenTitle, Section } from '@/ui/bits';
import { EventPoster, EventRow } from '@/ui/EventCard';
import { Container, useLayout } from '@/ui/layout';
import { RowSkeleton } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

/**
 * Saved Events — the mockup's frame: the title, then each saved event as a
 * photo, its name and date, and the heart to unsave. From the account
 * (GET /me/saved-events), so the list follows the person to a new phone.
 */
export default function Saved() {
  const insets = useSafeAreaInsets();
  const token = useToken();
  const { isSaved, flip } = useSaved();
  const { tablet, columns, columnWidth, gutter } = useLayout();
  const q = useQuery({
    queryKey: ['saved', 'list'],
    queryFn: () => savedEvents(token as string).then((r) => r.data),
    enabled: Boolean(token),
  });

  const all = q.data ?? [];
  const soon = all.filter((e) => !e.isPast).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const past = all.filter((e) => e.isPast).sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  // Past ones after a "Past events" heading, not mixed in at the end (2026-12-02).
  type Item = { kind: 'event'; e: (typeof all)[number] } | { kind: 'head' };
  const items: Item[] = [...soon.map((e) => ({ kind: 'event' as const, e })), ...(past.length ? [{ kind: 'head' as const }] : []), ...past.map((e) => ({ kind: 'event' as const, e }))];
  const n = tablet ? Math.max(2, columns(240, space.lg)) : 1;
  const w = columnWidth(n, space.lg);
  const list = n > 1 ? [...soon, ...past] : null;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* The same big title as Explore (2026-12-02: the tabs had two styles). */}
      <Container>
        <ScreenTitle title="Saved" />
        {token && all.length ? <Text variant="small" color={colors.muted} style={styles.count}>{soon.length} coming up{past.length ? ` · ${past.length} past` : ''}</Text> : null}
      </Container>
      {!token ? (
        <Empty icon="heart" title="Keep the ones you love" body="Sign in and tap the heart on any event to keep it here." action="Sign In" onAction={() => router.push('/sign-in')} />
      ) : q.isLoading ? (
        <Container>{[0, 1, 2].map((i) => <RowSkeleton key={i} />)}</Container>
      ) : q.isError ? (
        <Failed message={messageFor(q.error)} onRetry={() => { void q.refetch(); }} />
      ) : list ? (
        <FlatList
          key={`cols-${n}`}
          data={list}
          numColumns={n}
          keyExtractor={(e) => e.id}
          contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
          columnWrapperStyle={{ gap: space.lg }}
          ItemSeparatorComponent={() => <View style={{ height: space.lg }} />}
          refreshControl={<RefreshControl tintColor={colors.accent} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
          renderItem={({ item }) => <View style={{ width: w }}><EventPoster event={item} saved={isSaved(item.id)} onHeart={() => flip(item.id)} /></View>}
          ListEmptyComponent={<Empty icon="heart" title="Nothing saved yet" body="Tap the heart on an event to keep it here." action="Explore Events" onAction={() => router.push('/(tabs)/explore')} />}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(it) => (it.kind === 'head' ? 'past-head' : it.e.id)}
          contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
          ItemSeparatorComponent={() => <View style={{ height: space.md }} />}
          refreshControl={<RefreshControl tintColor={colors.accent} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} />}
          renderItem={({ item }) => (item.kind === 'head'
            ? <Section title="Past events" style={{ marginTop: space.lg, marginBottom: 0 }} />
            : <EventRow big event={item.e} saved={isSaved(item.e.id)} onHeart={() => flip(item.e.id)} />)}
          ListEmptyComponent={<Empty icon="heart" title="Nothing saved yet" body="Tap the heart on an event to keep it here." action="Explore Events" onAction={() => router.push('/(tabs)/explore')} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  count: { marginTop: -space.sm, marginBottom: space.xs },
  list: { paddingTop: space.sm, paddingBottom: space.xxl, flexGrow: 1 },
});
