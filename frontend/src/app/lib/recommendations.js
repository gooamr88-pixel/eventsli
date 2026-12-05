/**
 * The kinds of events a signed-in visitor books and saves, kept in a cookie
 * so /events can ask for "Recommended" with them from the server
 * (2026-12-05). Only category slugs ("music,comedy") — nothing about who the
 * visitor is. Cleared when there are none (signed out, or nothing booked).
 */
export const PREFER_COOKIE = 'es_prefer';

const SLUGS = /^[a-z0-9_]+(,[a-z0-9_]+){0,4}$/;

/** The cookie's value as the API's `prefer`, or '' — anything else is ignored. */
export function preferFromCookie(value) {
  const v = String(value || '').trim();
  return SLUGS.test(v) ? v : '';
}

/** Browser only. */
export function savePrefer(categories) {
  if (typeof document === 'undefined') return;
  const value = (categories || []).filter((c) => /^[a-z0-9_]+$/.test(c)).slice(0, 5).join(',');
  document.cookie = value
    ? `${PREFER_COOKIE}=${value}; Path=/; Max-Age=${30 * 86_400}; SameSite=Lax`
    : `${PREFER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}
