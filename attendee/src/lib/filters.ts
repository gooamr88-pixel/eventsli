/**
 * THE EVENT FILTERS (owner, 2026-12-02: "When you click on the filter you
 * should have same options that we have on the website — date, location,
 * country, name, venue"). One shape for Home's filter button and Explore's,
 * and the one place that turns it into GET /public/events parameters.
 *
 *   name     the event's name (the API's `q`, which also matches venue names)
 *   venue    the venue's name only (`venue`)
 *   place    a city, or words of a street address (`city`, as the website's
 *            "City and address" box)
 *   country  ISO code (`country`)
 *   when     'today' | 'tomorrow' | 'weekend' | 'week' | 'month', or one day
 *            as yyyy-mm-dd → `from` / `to`, worked out in the phone's own time
 *   category a category slug
 *   onSale   only events whose tickets are sold here (the website's
 *            "Tickets on sale")
 *
 * They travel to Explore as route params (`toParams` / `fromParams`), so the
 * date is worked out when the list is asked for, not when the button was
 * pressed.
 */
export type DateChoice = 'today' | 'tomorrow' | 'weekend' | 'week' | 'month' | string;

export type Filters = {
  name: string;
  venue: string;
  place: string;
  country: string | null;
  when: DateChoice | null;
  category: string | null;
  onSale: boolean;
};

export const NO_FILTERS: Filters = { name: '', venue: '', place: '', country: null, when: null, category: null, onSale: false };

export const DATE_CHOICES: { key: DateChoice; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'weekend', label: 'This weekend' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'month', label: 'This month' },
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function startOfDay(d: Date): Date {
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  return s;
}
function addDays(d: Date, n: number): Date {
  const s = new Date(d);
  s.setDate(s.getDate() + n);
  return s;
}

/** yyyy-mm-dd of a phone-local day. */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Friday 00:00 to Monday 00:00 — the website's rule (QuickFilters.weekendRange):
 * on a Saturday or Sunday, the weekend already under way.
 */
export function weekendRange(now: Date): { from: Date; to: Date } {
  const day = now.getDay();
  const start = startOfDay(now);
  const back = day === 0 ? 2 : day === 6 ? 1 : 0;
  const from = back ? addDays(start, -back) : addDays(start, 5 - day);
  return { from, to: addDays(from, 3) };
}

/** The `from` / `to` a choice means, as ISO instants; null for "any date". */
export function dateRange(when: DateChoice | null, now: Date = new Date()): { from: string; to: string } | null {
  if (!when) return null;
  const today = startOfDay(now);
  let from: Date;
  let to: Date;
  if (when === 'today') { from = now; to = addDays(today, 1); }
  else if (when === 'tomorrow') { from = addDays(today, 1); to = addDays(today, 2); }
  else if (when === 'weekend') {
    const w = weekendRange(now);
    from = w.from < now ? now : w.from;
    to = w.to;
  } else if (when === 'week') { from = now; to = addDays(today, 8); }
  else if (when === 'month') { from = now; to = new Date(today.getFullYear(), today.getMonth() + 1, 1); }
  else if (DAY.test(when)) {
    const [y, m, d] = when.split('-').map(Number);
    from = new Date(y, m - 1, d);
    to = addDays(from, 1);
  } else return null;
  return { from: from.toISOString(), to: to.toISOString() };
}

/** "Today", "This weekend", or "Wed 3 Dec" for one day. */
export function dateLabel(when: DateChoice | null): string {
  if (!when) return 'Any date';
  const fixed = DATE_CHOICES.find((c) => c.key === when);
  if (fixed) return fixed.label;
  if (!DAY.test(when)) return 'Any date';
  const [y, m, d] = when.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** How many filters are on — the number on the filter button. */
export function filterCount(f: Filters): number {
  return [f.name.trim(), f.venue.trim(), f.place.trim(), f.country, f.when, f.category, f.onSale].filter(Boolean).length;
}

/**
 * What GET /public/events is asked for these filters — one rule for Explore's
 * list and the sheet's live count, so "Show 12 events" means the 12 shown.
 * A place or a country chosen here wins over Home's city (`homeCity`):
 * "Canada" with the city still set to Houston would always be empty.
 */
export function eventQueryFor(f: Filters, homeCity: string | null | undefined, now: Date = new Date()) {
  const range = dateRange(f.when, now);
  return {
    q: f.name.trim() || undefined,
    venue: f.venue.trim() || undefined,
    city: f.place.trim() || (f.country ? undefined : homeCity || undefined),
    country: f.country ?? undefined,
    category: f.category ?? undefined,
    from: range?.from,
    to: range?.to,
    onSale: f.onSale || undefined,
  };
}

/** The emoji flag of a two-letter country code ("CA" → 🇨🇦); '' when it is not one. */
export function flagOf(code: string | null | undefined): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...code.toUpperCase().split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** "Fri 4 – Sun 6 Dec": what a quick date choice covers, said under it. */
export function dateHint(when: DateChoice, now: Date = new Date()): string {
  const fmt = (d: Date, month = true) => d.toLocaleDateString('en', month ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric' });
  const today = startOfDay(now);
  if (when === 'today') return fmt(today);
  if (when === 'tomorrow') return fmt(addDays(today, 1));
  if (when === 'weekend') {
    const w = weekendRange(now);
    return `${fmt(w.from, false)} – ${fmt(addDays(w.to, -1))}`;
  }
  if (when === 'week') return `${fmt(today, false)} – ${fmt(addDays(today, 7))}`;
  if (when === 'month') return today.toLocaleDateString('en', { month: 'long', year: 'numeric' });
  return dateLabel(when);
}

export type FilterParams = {
  q?: string; venue?: string; place?: string; country?: string; when?: string; category?: string; onSale?: string;
};

/** As Explore's route params; only what is set. */
export function toParams(f: Filters): FilterParams {
  const out: FilterParams = {};
  if (f.name.trim()) out.q = f.name.trim();
  if (f.venue.trim()) out.venue = f.venue.trim();
  if (f.place.trim()) out.place = f.place.trim();
  if (f.country) out.country = f.country;
  if (f.when) out.when = f.when;
  if (f.category) out.category = f.category;
  if (f.onSale) out.onSale = '1';
  return out;
}

export function fromParams(p: FilterParams): Filters {
  return {
    name: p.q ?? '',
    venue: p.venue ?? '',
    place: p.place ?? '',
    country: p.country ? p.country.toUpperCase() : null,
    when: p.when || null,
    category: p.category || null,
    onSale: p.onSale === '1' || p.onSale === 'true',
  };
}
