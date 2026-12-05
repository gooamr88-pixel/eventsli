import { ApiError } from '../api/client';
import { eventDay } from '../api/endpoints';
import type { Order } from '../api/types';
import { clearDay, loadDay, pruneDays, saveDay } from './dayCache';

/**
 * EVENT DAY, SAVED BEFORE IT IS NEEDED (2026-12-04 review). The Event Day page
 * keeps a copy on the phone, but only once it has been opened with a signal —
 * and the first time someone opens it may well be at a venue with none. So
 * when My Tickets loads, the day page of every event in the next three days is
 * fetched and saved quietly, a few at a time. Best-effort: a failure costs
 * nothing but this head start.
 */
export const PREFETCH_WITHIN_MS = 3 * 24 * 3_600_000;
const MAX = 4;
/** A copy this fresh is not fetched again: My Tickets refreshes often. */
const FRESH_MS = 15 * 60_000;

/** The events worth saving now: soon, not over, not cancelled, one per event. */
export function eventsToPrefetch(orders: Order[], now = Date.now()): string[] {
  const ids: string[] = [];
  for (const o of orders) {
    const e = o.event;
    if (!e || e.cancelled || ids.includes(e.id)) continue;
    if (!o.tickets.some((t) => !t.transferredAway && t.status !== 'void')) continue;
    const start = Date.parse(e.startsAt);
    const end = Date.parse(e.endsAt || '') || start + 6 * 3_600_000;
    if (!Number.isFinite(start) || end < now || start - now > PREFETCH_WITHIN_MS) continue;
    ids.push(e.id);
  }
  return ids.slice(0, MAX);
}

/** Events this account still holds a ticket for: their saved pages stay. */
export function heldEventIds(orders: Order[]): string[] {
  return [...new Set(orders.filter((o) => o.event && o.tickets.some((t) => !t.transferredAway && t.status !== 'void')).map((o) => o.event!.id))];
}

export async function prefetchDays(token: string, userId: string, orders: Order[]): Promise<void> {
  await pruneDays(heldEventIds(orders));
  for (const id of eventsToPrefetch(orders)) {
    try {
      const have = await loadDay(userId, id);
      if (have && Date.now() - have.savedAt < FRESH_MS) continue;
      const askedAt = Date.now();
      await saveDay(userId, await eventDay(token, id), askedAt);
    } catch (err) {
      // No longer theirs: its copy goes. No signal: the page fetches when opened.
      if (err instanceof ApiError && err.status === 404) await clearDay(id);
    }
  }
}
