import { PUBLIC_API_URL } from '../utils/apiClient';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * DISCOVERY ENGAGEMENT, FROM THE BROWSER (2026-12-05).
 *
 * What an event list showed (impressions), what was opened from it (clicks)
 * and what was bought after being opened from it (purchases) — so the
 * recommended order's weights can be tuned on real behaviour, and so we can
 * see whether the cap on free listings hides them from people who want them
 * (backend services/discoveryMetrics.js, Admin › Discovery).
 *
 * What is sent: a RANDOM session id made in this browser (renewed every 30
 * days), the list it came from, and event ids with their places. Never an
 * account id, a name or a location. Nothing at all when the browser asks not
 * to be tracked (Do Not Track or Global Privacy Control).
 *
 * Fire and forget: a failed send costs the visitor nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const SID_KEY = 'eventsli.disc.sid';
const CLICKS_KEY = 'eventsli.disc.clicks';
const SID_DAYS = 30;
const ATTRIBUTE_HOURS = 24;

function allowed() {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator || {};
  return !(nav.doNotTrack === '1' || window.doNotTrack === '1' || nav.globalPrivacyControl === true);
}

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: fine */ }
}

/** This browser's random id, made on first use and renewed after 30 days. */
export function sessionId(now = Date.now()) {
  const saved = readJson(SID_KEY, null);
  if (saved?.id && now - saved.at < SID_DAYS * 86_400_000) return saved.id;
  const id = (window.crypto?.randomUUID?.() || `${now.toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '');
  writeJson(SID_KEY, { id, at: now });
  return id;
}

function send(batch) {
  if (!allowed() || !batch.items.length) return;
  const body = JSON.stringify({ client: 'web', sessionId: sessionId(), ...batch });
  try {
    fetch(`${PUBLIC_API_URL}/public/discovery/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {});
  } catch { /* never in the way */ }
}

/**
 * What a list showed. `context` is what the list was ranked with (prefer,
 * nearCity, …) so the server can score each event the same way.
 */
export function trackImpressions({ surface, sort, context = {}, events = [] }) {
  const items = events.slice(0, 60).map((e, i) => ({ eventId: e.id, kind: 'impression', position: i })).filter((i) => i.eventId);
  send({ surface, sort, context, items });
}

/** An event opened from a list; remembered for a day so a purchase can be credited to that list. */
export function trackClick({ surface, sort, context = {}, event, position }) {
  if (!event?.id) return;
  send({ surface, sort, context, items: [{ eventId: event.id, kind: 'click', position }] });
  if (!allowed()) return;
  const now = Date.now();
  const recent = readJson(CLICKS_KEY, []).filter((c) => now - c.at < ATTRIBUTE_HOURS * 3_600_000 && c.eventId !== event.id);
  writeJson(CLICKS_KEY, [{ eventId: event.id, slug: event.slug || null, surface, sort, position, at: now }, ...recent].slice(0, 20));
}

/** On the order confirmation: if this event was opened from a list in the last day, credit that list. */
export function trackPurchase(event) {
  if (!allowed() || !event) return;
  const now = Date.now();
  const clicks = readJson(CLICKS_KEY, []).filter((c) => now - c.at < ATTRIBUTE_HOURS * 3_600_000);
  const hit = clicks.find((c) => (event.id && c.eventId === event.id) || (event.slug && c.slug === event.slug));
  if (!hit) return;
  writeJson(CLICKS_KEY, clicks.filter((c) => c !== hit));
  send({ surface: hit.surface, sort: hit.sort, items: [{ eventId: hit.eventId, kind: 'purchase', position: hit.position }] });
}
