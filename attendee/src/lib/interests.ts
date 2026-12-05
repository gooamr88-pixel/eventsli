/**
 * What this person likes, for the recommended order (2026-12-05).
 *
 * The server ranks /public/events by quality, place, timing and interests
 * (backend utils/ranking.js). That list is public and cached per URL, so the
 * interests travel IN THE URL as a short category list, never as an account
 * id: the same URL gives everybody the same answer, and the server learns
 * nothing about who asked.
 *
 * Built only from what is already on the phone: the kinds of events this
 * person booked (tickets count twice) and saved. No tracking of what they
 * looked at.
 */

type WithCategory = { category?: string | null } | null | undefined;

/** Up to five categories, most wanted first, as the API's `prefer` value; undefined when nothing is known. */
export function preferFrom(booked: WithCategory[], saved: WithCategory[] = []): string | undefined {
  const score = new Map<string, number>();
  const add = (c: string | null | undefined, n: number) => {
    if (!c) return;
    score.set(c, (score.get(c) ?? 0) + n);
  };
  for (const b of booked) add(b?.category, 2);
  for (const s of saved) add(s?.category, 1);
  const top = [...score.entries()]
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([c]) => c)
    .filter((c) => /^[a-z0-9_]+$/.test(c));
  return top.length ? top.join(',') : undefined;
}

