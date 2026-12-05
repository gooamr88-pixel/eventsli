import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { listEvents, savedEvents } from '../api/endpoints';
import type { EventCard } from '../api/types';
import { useSession, useToken } from '../auth/session';
import { preferFrom } from '../lib/interests';
import { useTickets } from './useTickets';

/**
 * A PHOTO FOR EVERY CATEGORY TILE (2026-11-28, the mockup's Home and Explore).
 *
 * The board draws categories as photo tiles; Eventsli's categories carry no
 * picture (`imageUrl` is null on production for all of them). Rather than a
 * stock photo of somebody else's crowd, a tile shows the cover of a REAL
 * upcoming event in that category, in the city being browsed. A category
 * with nothing on gets the branded tile instead (CategoryTile).
 *
 * Same query as Home's upcoming list, so on Home it costs nothing extra.
 */
export function upcomingQuery(city: string | null | undefined, token: string | null, prefer?: string) {
  return {
    queryKey: ['events', 'upcoming', city ?? null, prefer ?? null] as const,
    // Recommended order (2026-12-05): quality, timing, the city and what this
    // person books, with free listings kept to their share of the top.
    queryFn: () => listEvents({ city: city ?? undefined, sort: 'recommended', prefer, limit: 30 }, token).then((r) => r.data),
  };
}

/**
 * The kinds of events this person books and saves, for `prefer` (lib/interests).
 * Signed out, or with nothing booked or saved: undefined, and the list is
 * ranked on quality, timing and place alone.
 */
export function usePrefer(): string | undefined {
  const token = useToken();
  const tickets = useTickets();
  const saved = useQuery({
    queryKey: ['saved', 'list'],
    queryFn: () => savedEvents(token as string).then((r) => r.data),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });
  return useMemo(
    () => preferFrom((tickets.data ?? []).map((o) => o.event), saved.data ?? []),
    [tickets.data, saved.data],
  );
}

export function coversByCategory(...lists: (EventCard[] | null | undefined)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const list of lists) {
    for (const e of list ?? []) {
      if (!e.category || !e.coverUrl || e.blurredCover || e.isPrivate || out.has(e.category)) continue;
      out.set(e.category, e.coverUrl);
    }
  }
  return out;
}

export function useCategoryCovers(): Map<string, string> {
  const token = useToken();
  const city = useSession((s) => s.city?.city);
  const prefer = usePrefer();
  const q = useQuery(upcomingQuery(city, token, prefer));
  return useMemo(() => coversByCategory(q.data), [q.data]);
}
