/**
 * RECOMMENDED ORDER FOR DISCOVERY (2026-12-05). Pure.
 *
 * "Soonest first" gave every event the same weight: a bare listing with no
 * photo posted five minutes ago sat above a well-made ticketed concert because
 * it started an hour earlier. Recommended order scores each event on four
 * things, each 0–1, and sorts by the weighted sum:
 *
 *   quality   a photo, a real description, a venue, the host's trust, and a
 *             penalty for spam signals                               (0.30)
 *   location  how close it is to the person, or their city/country   (0.25)
 *   timing    soon beats far off; happening now counts               (0.25)
 *   interest  the kinds of events this person books and saves       (0.20)
 *
 * When the person gives no location, or no interests, that part's weight is
 * shared out among the others, so an anonymous visitor is ranked on quality
 * and timing alone rather than on a neutral guess.
 *
 * Ticketed and display-only events are scored the same way. BALANCE is a
 * separate step (`balanceMix`): listings may take at most a share of every
 * top slice of the results while ticketed events are available, so free
 * listings cannot crowd out what people can book, and are never hidden when
 * there is nothing else to show.
 */

/**
 * The defaults. An admin tunes them in Settings › discovery (weight_*,
 * timing_days, distance_km); services/discoverySettings.js hands them in as
 * ctx.weights and ctx.tuning, and every impression is logged with the
 * version it was ranked under, so a change can be judged on real clicks and
 * purchases (docs/DISCOVERY-QUALITY.md).
 */
const WEIGHTS = Object.freeze({ quality: 0.30, location: 0.25, timing: 0.25, interest: 0.20 });
const TUNING = Object.freeze({ timingDays: 21, distanceKm: 25 });
const DAY = 86_400_000;

const toRad = (d) => (d * Math.PI) / 180;
function distanceKm(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const one = (v) => (Array.isArray(v) ? v[0] : v);
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** 0–1: how well made the listing is, and how far the host and the text can be trusted. */
function quality(row) {
  let q = 0;
  if (row.cover_url) q += 0.30;
  const words = String(row.description || '').trim().split(/\s+/).filter(Boolean).length;
  q += words >= 60 ? 0.20 : words >= 20 ? 0.12 : words >= 5 ? 0.05 : 0;
  if (row.venue_name || row.venue_address || (row.venue_lat !== null && row.venue_lat !== undefined)) q += 0.12;
  if (Array.isArray(row.highlights) && row.highlights.length) q += 0.03;
  if (row.logo_url) q += 0.03;
  const trust = one(row.organizers)?.trust_score;
  // Unknown trust (not computed yet) counts as a new host, not as zero.
  q += 0.32 * ((Number.isFinite(Number(trust)) && trust !== null ? Number(trust) : 30) / 100);
  const spam = row.spam_screen?.level;
  if (spam === 'likely') q *= 0.3;
  else if (spam === 'suspicious') q *= 0.7;
  return Math.max(0, Math.min(1, q));
}

/** 0–1, or null when the person gave no place. */
function location(row, where = {}, tuning = TUNING) {
  const hasPoint = Number.isFinite(where.lat) && Number.isFinite(where.lng);
  if (hasPoint && row.venue_lat !== null && row.venue_lat !== undefined && row.venue_lng !== null && row.venue_lng !== undefined) {
    const km = distanceKm(where.lat, where.lng, Number(row.venue_lat), Number(row.venue_lng));
    return 1 / (1 + km / (tuning.distanceKm || TUNING.distanceKm));   // default: 0 km → 1, 25 km → 0.5, 100 km → 0.2
  }
  if (where.city && same(row.city, where.city) && (!where.country || same(row.country, where.country))) return 1;
  if (where.country && same(row.country, where.country)) return 0.4;
  if (hasPoint || where.city || where.country) return 0.1;
  return null;
}

/** 0–1: tonight and this week high, a month out lower, half a year out low. */
function timing(row, now = Date.now(), tuning = TUNING) {
  if (row.coming_soon) return 0.3;   // no date to rank on yet
  const start = Date.parse(row.starts_at);
  const end = Date.parse(row.ends_at);
  if (!Number.isFinite(start)) return 0.3;
  if (start <= now && (!Number.isFinite(end) || end >= now)) return 0.85;   // on now
  const days = (start - now) / DAY;
  if (days < 0) return 0;
  return Math.exp(-days / (tuning.timingDays || TUNING.timingDays));   // default: 1 day → 0.95, a week → 0.72, a month → 0.24
}

/** 0–1, or null when there is nothing known about the person's interests. */
function interest(row, prefer = []) {
  if (!prefer.length) return null;
  const at = prefer.indexOf(row.category);
  if (at === -1) return 0;
  return 1 - at * 0.15;   // the first preference counts most
}

/**
 * @param {object} row  an events row with organizers ( trust_score ) and spam_screen
 * @param {{where?:object, prefer?:string[], now?:number}} ctx
 */
function scoreEvent(row, ctx = {}) {
  const tuning = { ...TUNING, ...(ctx.tuning || {}) };
  const weights = ctx.weights || WEIGHTS;
  const parts = {
    quality: quality(row),
    location: location(row, ctx.where, tuning),
    timing: timing(row, ctx.now ?? Date.now(), tuning),
    interest: interest(row, ctx.prefer || []),
  };
  const used = Object.entries(parts).filter(([k, v]) => v !== null && (weights[k] ?? 0) > 0);
  const total = used.reduce((s, [k]) => s + weights[k], 0);
  const score = total > 0 ? used.reduce((s, [k, v]) => s + (weights[k] / total) * v, 0) : 0;
  return { score: Math.round(score * 1000) / 1000, parts };
}

/**
 * Admin weights (any scale) → fractions summing to 1. All zero, missing or
 * nonsense → the defaults, so a bad setting can never empty the order.
 */
function normalizeWeights(w = {}) {
  const raw = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, Math.max(0, Number(w[k]) || 0)]));
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return { ...WEIGHTS };
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v / sum]));
}

/**
 * WHY THIS EVENT, in words a visitor understands (2026-12-05). Only reasons
 * that are true and that the visitor gave us: near the place they chose,
 * a kind of event they book or save, starting soon or on now. Quality and
 * the host's trust are never given as reasons (they are not the visitor's
 * business, and "well-made listing" is not a reason to go). At most two, the
 * strongest first.
 */
function reasons(row, parts, ctx = {}) {
  const out = [];
  const now = ctx.now ?? Date.now();
  const where = ctx.where || {};
  const hasPoint = Number.isFinite(where.lat) && Number.isFinite(where.lng);
  if (parts.location !== null && parts.location !== undefined) {
    if (hasPoint && row.venue_lat !== null && row.venue_lat !== undefined && parts.location >= 0.3) {
      const km = distanceKm(where.lat, where.lng, Number(row.venue_lat), Number(row.venue_lng));
      out.push({ code: 'nearby', strength: parts.location, text: km < 1 ? 'Right near you' : `${km < 10 ? km.toFixed(1) : Math.round(km)} km from you` });
    } else if (parts.location >= 1 && where.city && row.city) {
      out.push({ code: 'in_city', strength: 0.8, text: `In ${row.city}` });
    }
  }
  if (parts.interest !== null && parts.interest !== undefined && parts.interest > 0) {
    const label = one(row.event_categories)?.label || String(row.category || '').replace(/_/g, ' ');
    out.push({ code: 'interest', strength: parts.interest, text: `You like ${label.toLowerCase()}` });
  }
  const start = Date.parse(row.starts_at);
  const end = Date.parse(row.ends_at);
  if (!row.coming_soon && Number.isFinite(start)) {
    const hours = (start - now) / 3_600_000;
    if (start <= now && (!Number.isFinite(end) || end >= now)) out.push({ code: 'on_now', strength: 0.9, text: 'On now' });
    else if (hours >= 0 && hours <= 24) out.push({ code: 'soon', strength: 0.85, text: hours < 3 ? 'Starts soon' : 'Starts within a day' });
    else if (hours > 24 && hours <= 7 * 24) out.push({ code: 'this_week', strength: 0.6, text: 'This week' });
  }
  return out.sort((a, b) => b.strength - a.strength).slice(0, 2).map(({ code, text }) => ({ code, text }));
}

/** Rows, best first. Ties go to the sooner event, then the id, so the order is stable. */
function rankScored(rows, ctx = {}) {
  return rows
    .map((row) => ({ row, ...scoreEvent(row, ctx) }))
    .sort((a, b) => (b.score - a.score)
      || (Date.parse(a.row.starts_at) - Date.parse(b.row.starts_at))
      || String(a.row.id).localeCompare(String(b.row.id)));
}

function rank(rows, ctx = {}) {
  return rankScored(rows, ctx).map((r) => r.row);
}

const isListing = (row) => row.listing_type === 'display_only';

/**
 * Keep the rank order, but never let listings take more than `maxShare` of
 * any top slice while ticketed events are still waiting. A listing that would
 * break the share waits for the next slot; when the ticketed events run out,
 * the remaining listings follow in their own order.
 */
function balanceMix(rows, { maxShare = 0.35, listing = isListing } = {}) {
  const tickets = rows.filter((r) => !listing(r));
  const listings = rows.filter(listing);
  const out = [];
  let used = 0;
  let ti = 0;
  let li = 0;
  const rankOf = new Map(rows.map((r, i) => [r, i]));
  while (ti < tickets.length || li < listings.length) {
    const t = tickets[ti];
    const l = listings[li];
    const slot = out.length + 1;
    const allowed = Math.max(1, Math.floor(slot * maxShare));
    let takeListing;
    if (!t) takeListing = true;
    else if (!l) takeListing = false;
    else takeListing = rankOf.get(l) < rankOf.get(t) && used < allowed;
    if (takeListing) { out.push(l); li += 1; used += 1; } else { out.push(t); ti += 1; }
  }
  return out;
}

/**
 * For lists that must stay in TIME order (Tonight's sections): keep at most
 * `maxShare` of `cap` places for listings when there are enough ticketed
 * events to fill the rest, choosing the best-made listings, then put
 * everything back in the order it came.
 */
function capListings(items, { cap, maxShare = 0.35, rowOf = (x) => x, listing = isListing, ctx = {} } = {}) {
  const tickets = items.filter((x) => !listing(rowOf(x)));
  const listings = items.filter((x) => listing(rowOf(x)));
  const room = Math.max(Math.ceil(cap * maxShare), cap - tickets.length);
  if (listings.length <= room) return items.slice(0, cap);
  const keep = new Set(
    listings
      .map((x) => ({ x, s: scoreEvent(rowOf(x), ctx).score }))
      .sort((a, b) => b.s - a.s)
      .slice(0, room)
      .map((r) => r.x),
  );
  return items.filter((x) => !listing(rowOf(x)) || keep.has(x)).slice(0, cap);
}

/**
 * What the cap changed in the first `top` places (2026-12-05, monitoring):
 * how many free listings were there without it and with it. Recorded per
 * response (services/discoveryMetrics.js) to show whether the cap is pushing
 * free events out of sight.
 */
function capStats(before, after, top, listing = isListing) {
  const count = (rows) => rows.slice(0, top).filter((r) => listing(r)).length;
  const listingsBefore = count(before);
  const listingsAfter = count(after);
  return { listingsBefore, listingsAfter, capped: listingsAfter < listingsBefore };
}

module.exports = {
  WEIGHTS, TUNING, quality, location, timing, interest, scoreEvent, rank, rankScored, reasons, normalizeWeights,
  balanceMix, capListings, capStats, distanceKm,
};
