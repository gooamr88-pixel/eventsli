/**
 * ─────────────────────────────────────────────────────────────────────────────
 * TONIGHT (Live Guide plan §5): what's on now, tonight, tomorrow and this
 * weekend, near the person asking — in one call, already grouped.
 *
 * The time rules are pure functions here, pinned by test/tonight.test.js. The
 * query and the widening are in `build`, which the route calls.
 *
 * EVERY EVENT IS PLACED ON ITS OWN CLOCK. "Tonight" for a Cairo show is Cairo's
 * tonight, whatever the server's or the phone's zone: the bucket is decided by
 * the event's local date against today's local date in the same zone.
 *
 * MIDNIGHT MEANS "NO TIME ENTERED". Organizers who set a date only are stored
 * at 00:00 local (lib/format listedTime in the app says the same). Such an
 * event is "today", never "starting soon", and never "after midnight tonight".
 *
 * THE WEEKEND IS THE COUNTRY'S. Friday–Saturday across most of the Arab world,
 * Saturday–Sunday elsewhere (the UAE moved to Sat–Sun in 2022; Morocco, Tunisia
 * and Lebanon keep Sat–Sun).
 *
 * NOTHING IS INVENTED. "Selling fast" and "N left" come from the same real
 * availability the listings use; distance is measured, never a travel time we
 * cannot know. Only published events appear, which since the content rule
 * (2026-12-04) means only events that passed it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const { capListings, capStats } = require('../utils/ranking');

const FRI_SAT = new Set(['EG', 'SA', 'QA', 'KW', 'BH', 'OM', 'JO', 'IQ', 'DZ', 'LY', 'SD', 'YE', 'SY', 'PS', 'IL']);

/** JS weekday numbers (0 = Sunday) of the country's weekend. */
function weekendDays(country) {
  return FRI_SAT.has(String(country || '').toUpperCase()) ? [5, 6] : [6, 0];
}

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map();
function formatter(timeZone) {
  const key = timeZone || 'UTC';
  if (!formatters.has(key)) {
    let f;
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: key, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
      });
    } catch {
      f = formatter('UTC');
    }
    formatters.set(key, f);
  }
  return formatters.get(key);
}

/** { date: 'YYYY-MM-DD', hour, minute, weekday } of an instant on a zone's clock. */
function localParts(ms, timeZone) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAY[parts.weekday] ?? 0,
  };
}

/** Whole days from date `a` to date `b` (both 'YYYY-MM-DD'). */
function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

const SOON_MS = 3 * 3_600_000;
const SHORT_EVENT_MS = 12 * 3_600_000;
const AFTER_MIDNIGHT_HOUR = 5;
const NEXT_DAYS = 30;

/**
 * Where one event belongs right now, or null when it is over or too far off.
 *
 *   soon      on now (a show of under 12 hours that has started), or a timed
 *             start within the next three hours
 *   tonight   later today on its own clock, or a timed start before 5 AM
 *             tomorrow (a night out), or a long event still running today
 *   tomorrow  tomorrow's date
 *   weekend   the country's weekend days in the coming week, after tomorrow
 *   next      anything else in the next 30 days
 *
 * @param {{starts_at, ends_at, timezone, country}} e
 * @returns {null | {section, live, ongoing, untimed, startsInMin}}
 */
function placeEvent(e, now = Date.now()) {
  const start = Date.parse(e.starts_at);
  if (!Number.isFinite(start)) return null;
  const tz = e.timezone || 'UTC';
  const s = localParts(start, tz);
  const untimed = s.hour === 0 && s.minute === 0;
  const parsedEnd = Date.parse(e.ends_at || '');
  const end = Number.isFinite(parsedEnd) && parsedEnd > start
    ? parsedEnd
    : start + (untimed ? 24 * 3_600_000 : 3 * 3_600_000);
  if (end <= now) return null;

  const base = { live: false, ongoing: false, untimed, startsInMin: null };
  if (start <= now) {
    // A festival that began three days ago is "on today", not "starting soon".
    if (!untimed && end - start <= SHORT_EVENT_MS) return { ...base, section: 'soon', live: true };
    return { ...base, section: 'tonight', ongoing: true };
  }

  const diff = dayDiff(localParts(now, tz).date, s.date);
  if (!untimed && start - now <= SOON_MS) {
    return { ...base, section: 'soon', startsInMin: Math.max(1, Math.round((start - now) / 60_000)) };
  }
  if (diff <= 0) return { ...base, section: 'tonight' };
  if (diff === 1 && !untimed && s.hour < AFTER_MIDNIGHT_HOUR) return { ...base, section: 'tonight' };
  if (diff === 1) return { ...base, section: 'tomorrow' };
  if (diff >= 2 && diff <= 6 && weekendDays(e.country).includes(s.weekday)) return { ...base, section: 'weekend' };
  if (diff <= NEXT_DAYS) return { ...base, section: 'next' };
  return null;
}

const SECTIONS = Object.freeze(['soon', 'tonight', 'tomorrow', 'weekend', 'next']);
const CAPS = Object.freeze({ soon: 12, tonight: 24, tomorrow: 24, weekend: 24, next: 12 });

/** What the card's button says. Same rules as the event page's bottom bar. */
function ctaFor(card) {
  if (card.displayOnly) return 'info';
  if (card.availability?.soldOut) return 'soldout';
  if (card.fromPriceCents === 0) return 'free';
  return card.admissionType === 'general' ? 'tickets' : 'seats';
}

/**
 * Placed events → the sections, each in start order (then nearest), capped.
 * Ongoing long events sort after the timed ones of the same section: a
 * week-long exhibition should not push tonight's 8 PM show off the top.
 *
 * BALANCE (2026-12-05): with `balance`, free display-only listings take at
 * most `maxShare` of a section's places while ticketed events can fill the
 * rest; which listings stay is decided by quality (utils/ranking.js
 * capListings). The section stays in time order.
 */
function group(placed, { balance = null } = {}) {
  const out = Object.fromEntries(SECTIONS.map((k) => [k, []]));
  // What the cap changed across the sections (monitoring, 2026-12-05).
  const capReport = { listingsBefore: 0, listingsAfter: 0, capped: false };
  for (const p of placed) out[p.place.section].push(p);
  for (const k of SECTIONS) {
    out[k].sort((a, b) => (a.place.ongoing - b.place.ongoing)
      || (Date.parse(a.row.starts_at) - Date.parse(b.row.starts_at))
      || ((a.distance ?? 0) - (b.distance ?? 0)));
    if (balance) {
      const before = out[k].slice(0, CAPS[k]);
      out[k] = capListings(out[k], { cap: CAPS[k], maxShare: balance.maxShare, ctx: balance.ctx, rowOf: (p) => p.row });
      const st = capStats(before.map((p) => p.row), out[k].map((p) => p.row), CAPS[k]);
      capReport.listingsBefore += st.listingsBefore;
      capReport.listingsAfter += st.listingsAfter;
      capReport.capped = capReport.capped || st.capped;
    } else {
      out[k] = out[k].slice(0, CAPS[k]);
    }
  }
  if (balance) Object.defineProperty(out, 'capReport', { value: capReport, enumerable: false });
  return out;
}

/** The count that decides whether the area is wide enough: now, tonight, tomorrow. */
function primaryCount(groups) {
  return groups.soon.length + groups.tonight.length + groups.tomorrow.length;
}

const ENOUGH = 3;
const RADII = Object.freeze([30, 80, 250]);
const sameCity = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const sameCountry = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

/**
 * Narrow the catalogue to the person's area and widen until there is enough
 * to show — saying so (`widened`), never quietly. Pure: `rows` are event rows,
 * `measure(row)` gives a distance in km or null.
 *
 * @returns {{ groups, scope, widened }}
 */
function chooseArea(rows, { city, country, lat, lng, now = Date.now(), measure, balance = null } = {}) {
  const grouped = (placed) => group(placed, { balance });
  const placedAll = [];
  for (const row of rows) {
    const place = placeEvent(row, now);
    if (place) placedAll.push({ row, place, distance: null });
  }

  if (Number.isFinite(lat) && Number.isFinite(lng) && measure) {
    for (const p of placedAll) p.distance = measure(p.row);
    let groups = null;
    let used = RADII[0];
    for (const km of RADII) {
      used = km;
      groups = grouped(placedAll.filter((p) => p.distance !== null && p.distance <= km));
      if (primaryCount(groups) >= ENOUGH) break;
    }
    return {
      groups,
      scope: { kind: 'near', radiusKm: RADII[0] },
      widened: used > RADII[0] ? { kind: 'radius', radiusKm: used } : null,
    };
  }

  if (city) {
    // The name AND the country when it is known: Alexandria, Egypt is not
    // Alexandria, Virginia; London, Ontario is not London.
    const inCity = grouped(placedAll.filter((p) => sameCity(p.row.city, city) && (!country || sameCountry(p.row.country, country))));
    const cityCountry = country || placedAll.find((p) => sameCity(p.row.city, city))?.row.country || null;
    if (primaryCount(inCity) < ENOUGH && cityCountry) {
      const inCountry = grouped(placedAll.filter((p) => sameCountry(p.row.country, cityCountry)));
      if (primaryCount(inCountry) > primaryCount(inCity)) {
        return { groups: inCountry, scope: { kind: 'city', city, country: cityCountry }, widened: { kind: 'country', country: cityCountry } };
      }
    }
    return { groups: inCity, scope: { kind: 'city', city, country: cityCountry }, widened: null };
  }

  return { groups: grouped(placedAll), scope: { kind: 'everywhere' }, widened: null };
}

module.exports = {
  weekendDays, localParts, dayDiff, placeEvent, group, chooseArea, ctaFor, primaryCount,
  SECTIONS, CAPS, RADII, ENOUGH,
};
