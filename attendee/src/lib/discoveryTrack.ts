import * as SecureStore from 'expo-secure-store';

import { API_URL } from '../api/client';

/**
 * DISCOVERY ENGAGEMENT, FROM THE APP (2026-12-05) — the same as the website's
 * frontend/src/app/lib/discoveryTrack.js: what Home and Explore showed, what
 * was opened from them and what was bought after, so the recommended order
 * can be tuned on real behaviour and the free-listing cap watched (Admin ›
 * Discovery on the website).
 *
 * Sent: a RANDOM id made on this phone (renewed every 30 days), the list,
 * event ids and their places. Never the account, a name or a location.
 * Fire and forget: a failed send costs nothing. A purchase is credited only
 * to an event opened from a list since the app started (kept in memory).
 */

export type Surface = 'app_home' | 'app_explore';
export type Sort = 'recommended' | 'date';
type Context = { prefer?: string; nearCity?: string; nearCountry?: string };
type Item = { eventId: string; kind: 'impression' | 'click' | 'purchase'; position?: number };

const KEY = 'eventsli.app.disc';
const DAYS = 30;
const DAY_MS = 86_400_000;

let sid: string | null = null;
const clicks = new Map<string, { eventId: string; surface: Surface; sort: Sort; position?: number; at: number }>();
const seen = new Map<string, Set<string>>();

function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return (c?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '');
}

async function getSessionId(now = Date.now()): Promise<string> {
  if (sid) return sid;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const saved = raw ? (JSON.parse(raw) as { id: string; at: number }) : null;
    if (saved?.id && now - saved.at < DAYS * DAY_MS) {
      sid = saved.id;
      return sid;
    }
  } catch { /* fall through to a new one */ }
  sid = randomId();
  void SecureStore.setItemAsync(KEY, JSON.stringify({ id: sid, at: now })).catch(() => {});
  return sid;
}

async function send(surface: Surface, sort: Sort, context: Context, items: Item[]) {
  if (!items.length) return;
  try {
    const sessionId = await getSessionId();
    await fetch(`${API_URL}/public/discovery/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: 'app', sessionId, surface, sort, context, items }),
    });
  } catch { /* never in the way */ }
}

/**
 * What a list showed. A list that grows (Explore's next page) sends only the
 * events not sent before for the same list and context, each with its place.
 */
export function trackImpressions(surface: Surface, sort: Sort, context: Context, events: { id: string }[]) {
  const key = [surface, sort, context.prefer ?? '', context.nearCity ?? ''].join('|');
  const sent = seen.get(key) ?? new Set<string>();
  seen.set(key, sent);
  const items: Item[] = [];
  events.forEach((e, position) => {
    if (sent.has(e.id) || items.length >= 60) return;
    sent.add(e.id);
    items.push({ eventId: e.id, kind: 'impression', position });
  });
  void send(surface, sort, context, items);
}

/** An event opened from a list. */
export function trackClick(surface: Surface, sort: Sort, context: Context, event: { id: string; slug: string }, position: number) {
  clicks.set(event.slug, { eventId: event.id, surface, sort, position, at: Date.now() });
  void send(surface, sort, context, [{ eventId: event.id, kind: 'click', position }]);
}

/** After a completed order: credit the list it was opened from, if any, in the last day. */
export function trackPurchase(slug: string | null | undefined) {
  if (!slug) return;
  const hit = clicks.get(slug);
  if (!hit || Date.now() - hit.at > DAY_MS) return;
  clicks.delete(slug);
  void send(hit.surface, hit.sort, {}, [{ eventId: hit.eventId, kind: 'purchase', position: hit.position }]);
}
