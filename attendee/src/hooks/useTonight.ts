import { useQuery } from '@tanstack/react-query';

import { tonight } from '../api/endpoints';
import { useSession } from '../auth/session';
import type { Position } from '../lib/location';
import type { NearStatus } from './useNearMe';

/**
 * Tonight's feed for where the person is looking (2026-12-04):
 *
 *   a city they chose ("Cairo ▾")   → that city, widened to its country if quiet
 *   else, location already allowed  → near the phone, widened 30 → 80 → 250 km
 *   else                            → everywhere, soonest first
 *
 * Never asks for location by itself: the near-me prompt stays one tap on
 * Home's Near You card (hooks/useNearMe). Refreshed every five minutes while
 * open, because "starts in 40 min" goes stale.
 */
export function useTonight(near: { status: NearStatus; pos: Position | null }) {
  const city = useSession((s) => s.city);
  const where = city
    ? { city: city.city, country: city.country }
    : near.pos ? { lat: near.pos.lat, lng: near.pos.lng } : {};
  // Wait for the location check before the first ask, so the feed does not
  // load "everywhere" and then jump to "near you" a moment later.
  const ready = Boolean(city) || near.status !== 'checking';
  const key = 'city' in where ? ['city', where.city] : 'lat' in where
    ? ['near', Math.round((where.lat ?? 0) * 100), Math.round((where.lng ?? 0) * 100)] : ['all'];
  const q = useQuery({
    queryKey: ['tonight', ...key],
    queryFn: () => tonight(where),
    enabled: ready,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  return { ...q, city };
}
