import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { categories, categoryCounts } from '../api/endpoints';
import type { Category, EventCard } from '../api/types';
import { categoriesWithEvents, categoryCountMap } from '../lib/home';

/**
 * ONLY CATEGORIES WITH EVENTS (owner, 2026-12-05): Home's tiles, Explore's
 * chips and tiles and the filter sheet all show a category only when tapping
 * it opens a list with something in it.
 *
 * Counted by the server for the same place the list will be asked for (a
 * city, a country, or everywhere). A server without `withCounts`, or a failed
 * count, falls back to the events this screen already loaded (`loaded`).
 */
export function useCategoryCounts(scope: { city?: string | null; country?: string | null }, loaded: EventCard[] | undefined, enabled = true) {
  const city = scope.city || null;
  const country = scope.country || null;
  const cats = useQuery({ queryKey: ['categories'], queryFn: categories, staleTime: 3_600_000 });
  const server = useQuery({
    queryKey: ['categories', 'counts', city, country],
    queryFn: () => categoryCounts(city, country).catch(() => null),
    staleTime: 60_000,
    enabled,
  });
  const counts = useMemo(() => categoryCountMap(server.data, loaded ?? []), [server.data, loaded]);
  // An older server (no counts) and nothing loaded for this place: we cannot
  // tell which are empty, so every category stays offered rather than none.
  const unknown = server.isFetched && !server.data && !loaded;
  const shown: (Category & { count: number })[] = useMemo(
    () => (unknown ? (cats.data ?? []).map((c) => ({ ...c, count: 0 })) : categoriesWithEvents(cats.data ?? [], counts)),
    [cats.data, counts, unknown],
  );
  return { all: cats.data ?? [], shown, counts, loading: cats.isLoading || (enabled && server.isLoading), refetch: () => { void cats.refetch(); void server.refetch(); } };
}
