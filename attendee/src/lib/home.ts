import type { Category, City, EventCard } from '../api/types';

/**
 * What Home shows, decided from the events themselves (2026-11-28, "poster-
 * first" — the owner's choice after Home read as empty on production data:
 * nine events in eight cities, so most rows vanished and the first category
 * tile was one with nothing in it).
 */

/**
 * Upcoming events per category: the server's count when it sent one
 * (`categoryCounts`), else counted from the events already loaded.
 */
export function categoryCountMap(serverCounts: Record<string, number> | null | undefined, events: EventCard[]): Map<string, number> {
  if (serverCounts) return new Map(Object.entries(serverCounts).filter(([, n]) => n > 0));
  const counts = new Map<string, number>();
  for (const e of events) if (!e.isPast && e.category) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  return counts;
}

/**
 * ONLY the categories that have something on, busiest first (owner,
 * 2026-12-05: "hide empty ones so people never land on No events found").
 * None with events = none at all — never the whole list as a stand-in.
 */
export function categoriesWithEvents(cats: Category[], counts: Map<string, number> | EventCard[]): (Category & { count: number })[] {
  const m = Array.isArray(counts) ? categoryCountMap(null, counts) : counts;
  return cats
    .map((c, i) => ({ ...c, count: m.get(c.slug) ?? 0, i }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.i - b.i)
    .map(({ i: _i, ...c }) => c);
}

/**
 * Every country that has events, busiest first: the server's own list when
 * it sends one, else added up from the cities.
 */
export function countriesWithEvents(data: { cities?: City[]; countries?: { country: string; events: number }[] } | undefined): { country: string; events: number }[] {
  let list = data?.countries;
  if (!list) {
    const m = new Map<string, number>();
    for (const c of data?.cities ?? []) if (c.country) m.set(c.country, (m.get(c.country) ?? 0) + c.events);
    list = [...m.entries()].map(([country, events]) => ({ country, events }));
  }
  return list.filter((c) => c.country && c.events > 0)
    .sort((a, b) => b.events - a.events || a.country.localeCompare(b.country));
}

/**
 * EACH EVENT ONCE ON HOME (owner, 2026-12-05: the same event sat in the top
 * banner and again in "Coming up near you"). Sections are given top to
 * bottom; an event keeps the first place it appears and is dropped from every
 * section below it. Each list's own repeats go too.
 */
export function oncePerPage<T extends { id: string }>(...sections: (readonly T[] | null | undefined)[]): T[][] {
  const seen = new Set<string>();
  return sections.map((list) => (list ?? []).filter((e) => !seen.has(e.id) && Boolean(seen.add(e.id))));
}

/** The Tonight feed without the events already shown higher up the page. */
export function feedWithout<F extends { sections: { events: { id: string }[] }[] }>(feed: F | undefined, ids: Set<string>): F | undefined {
  if (!feed || !ids.size) return feed;
  return { ...feed, sections: feed.sections.map((s) => ({ ...s, events: s.events.filter((e) => !ids.has(e.id)) })) };
}

/**
 * The "Coming up" list: soonest first, not past, no repeats, and not the ones
 * already on the Trending posters above — unless that would leave fewer than
 * two, when the list shows everything rather than looking empty.
 */
export function comingUp(events: EventCard[], shownAbove: EventCard[], limit = 8): EventCard[] {
  const seen = new Set<string>();
  const sorted = events
    .filter((e) => !e.isPast && !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const above = new Set(shownAbove.map((e) => e.id));
  const fresh = sorted.filter((e) => !above.has(e.id));
  return (fresh.length >= 2 ? fresh : sorted).slice(0, limit);
}

/** Cities with events, busiest first — the "By city" chips. */
export function citiesWithEvents(cities: City[] | undefined): City[] {
  return [...(cities ?? [])].filter((c) => c.events > 0).sort((a, b) => b.events - a.events || a.city.localeCompare(b.city));
}
