import type { TonightCard, TonightFeed, TonightSection } from '../api/types';
import { money } from './format';
import { clock, isUntimed, shortDay, translate, type Key, type Lang } from './i18n';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * How Tonight's cards read (2026-12-04). Pure, so the words are tested.
 *
 * Every card answers three questions at a glance: WHEN ("On now", "In 40
 * min", "9:00 PM", "Tomorrow · 8:00 PM"), WHERE (venue, and how far when the
 * phone's position is known) and HOW MUCH ("From EGP 250", "Free"). A
 * scarcity line appears only when the stock says so — "Selling fast" from the
 * server's own rule, "12 left" from real seats — never invented.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Below this many left, the number itself is worth saying. */
export const FEW_LEFT = 20;

/**
 * `now` keeps "In 40 min" true between refreshes: the server's minutes were
 * counted when the feed was fetched.
 */
export function whenLabel(c: TonightCard, lang: Lang, now?: number): string {
  const t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v);
  const s = c.tonight;
  const start = Date.parse(c.startsAt);
  const mins = s.startsInMin !== null && now !== undefined ? Math.round((start - now) / 60_000) : s.startsInMin;
  if (s.live || (mins !== null && mins <= 0)) return t('onNow');
  if (s.ongoing) return t('onToday');
  const time = isUntimed(c.startsAt, c.timezone) ? '' : clock(c.startsAt, c.timezone, lang);
  if (mins !== null && mins < 60) return t('inMin', { n: mins });
  if (mins !== null) return time;
  if (s.section === 'tonight') return time || t('today');
  if (s.section === 'tomorrow') return time ? `${t('tomorrow')} · ${time}` : t('tomorrow');
  const day = shortDay(c.startsAt, c.timezone, lang);
  return time ? `${day} · ${time}` : day;
}

/** "From EGP 250" / "Free" / '' when there is no price to say. */
export function priceLabel(c: TonightCard, lang: Lang): string {
  if (c.displayOnly) return '';
  if (c.fromPriceCents === 0) return translate(lang, 'free');
  if (c.fromPriceCents === null || c.fromPriceCents === undefined || !c.currency) return '';
  return translate(lang, 'fromPrice', { price: money(c.fromPriceCents, c.currency) });
}

/** "Selling fast", "12 left" or null — only from real stock. */
export function scarcity(c: TonightCard, lang: Lang): string | null {
  const a = c.availability;
  if (!a || a.soldOut) return null;
  const left = a.seatsAvailable;
  if (typeof left === 'number' && left > 0 && left <= FEW_LEFT) return translate(lang, 'left', { n: left });
  if (a.sellingFast) return translate(lang, 'sellingFast');
  return null;
}

export function whereLabel(c: TonightCard, lang: Lang): string {
  const place = [c.venue, c.city].filter(Boolean).join(' · ');
  if (c.distanceKm === undefined || c.distanceKm === null) return place;
  const km = translate(lang, 'km', { n: c.distanceKm });
  return place ? `${place} · ${km}` : km;
}

export function ctaLabel(c: TonightCard, lang: Lang): string {
  return translate(lang, `cta_${c.tonight.cta}` as Key);
}

export const SECTION_TITLE: Record<TonightSection, Key> = {
  soon: 'sec_soon', tonight: 'sec_tonight', tomorrow: 'sec_tomorrow', weekend: 'sec_weekend', next: 'sec_next',
};

export type Filter = { kind: 'all' } | { kind: 'free' } | { kind: 'category'; slug: string };

export function matches(c: TonightCard, f: Filter): boolean {
  if (f.kind === 'free') return c.fromPriceCents === 0;
  if (f.kind === 'category') return c.category === f.slug;
  return true;
}

/** The feed with a quick filter applied; empty sections dropped. */
export function filtered(feed: TonightFeed | undefined, f: Filter): TonightFeed['sections'] {
  return (feed?.sections ?? [])
    .map((s) => ({ key: s.key, events: s.events.filter((e) => matches(e, f)) }))
    .filter((s) => s.events.length > 0);
}

/**
 * The quick filters worth showing: "All", "Free" when something is free, and
 * the categories that have events in the feed, busiest first (at most six).
 */
export function quickFilters(feed: TonightFeed | undefined): { free: boolean; categories: { slug: string; label: string; count: number }[] } {
  const all = (feed?.sections ?? []).flatMap((s) => s.events);
  const counts = new Map<string, { slug: string; label: string; count: number }>();
  for (const e of all) {
    if (!e.category) continue;
    const c = counts.get(e.category) ?? { slug: e.category, label: e.categoryLabel || e.category, count: 0 };
    c.count += 1;
    counts.set(e.category, c);
  }
  return {
    free: all.some((e) => e.fromPriceCents === 0),
    categories: [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 6),
  };
}

/**
 * Home's band: the most immediate cards first — now/soon and tonight, else
 * tomorrow, else the weekend, else what's next — and the heading that says
 * which it is.
 */
export function bandPick(feed: TonightFeed | undefined, max = 8): { title: Key; events: TonightCard[] } | null {
  const by = (k: TonightSection) => feed?.sections.find((s) => s.key === k)?.events ?? [];
  const tonight = [...by('soon'), ...by('tonight')];
  if (tonight.length) return { title: 'tonightIn', events: [...tonight, ...by('tomorrow')].slice(0, max) };
  if (by('tomorrow').length) return { title: 'tomorrowIn', events: by('tomorrow').slice(0, max) };
  const later = [...by('weekend'), ...by('next')];
  if (later.length) return { title: 'comingUpIn', events: later.slice(0, max) };
  return null;
}

/**
 * The band's heading (owner, 2026-12-05): "Coming up in Everywhere" read
 * wrong. No place chosen → "Coming up" / "Tonight" / "Tomorrow"; a city or
 * country → "Coming up in Toronto"; around the phone → "Coming up near you".
 */
export function bandTitle(title: Key, feed: TonightFeed | undefined, lang: Lang, place?: string | null): string {
  const near = feed?.scope.kind === 'near';
  const named = feed?.scope.kind === 'city' ? feed.scope.city : place?.trim() || null;
  const plain: Record<string, Key> = { tonightIn: 'tonight', tomorrowIn: 'tomorrow', comingUpIn: 'comingUp' };
  const nearKey: Record<string, Key> = { tonightIn: 'tonightNearYou', tomorrowIn: 'tomorrowNearYou', comingUpIn: 'comingUpNearYou' };
  if (near) return translate(lang, nearKey[title] ?? title);
  if (named) return translate(lang, title, { city: named });
  return translate(lang, plain[title] ?? title);
}

/** Where the person is looking: the chosen city, "Near you", or everywhere. */
export function placeName(feed: TonightFeed | undefined, lang: Lang, city?: string | null): string {
  if (feed?.scope.kind === 'city') return feed.scope.city;
  if (feed?.scope.kind === 'near') return translate(lang, 'nearYou');
  return city || translate(lang, 'everywhere');
}
