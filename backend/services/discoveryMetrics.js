const { supabase } = require('../config/supabase');
const ranking = require('../utils/ranking');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * DISCOVERY ENGAGEMENT AND THE FREE-LISTING CAP (2026-12-05).
 *
 * Two things are measured, so the recommended order can be tuned on real
 * behaviour and the 35% cap on free listings can be watched:
 *
 *   ENGAGEMENT  the website and the app report what a list showed
 *               (impression), what was opened from it (click) and what was
 *               bought after being opened from it (purchase), with a random
 *               session id and nothing else about the person. Impressions are
 *               scored HERE, by the server, with the weights in force — the
 *               scores and the host trust inside them never go to a browser.
 *
 *   THE CAP     every recommended list and every Tonight answer counts how
 *               many free listings sat in its first places before and after
 *               the cap. Counted in memory and added to the day's row every
 *               few minutes (one write, not one per request). A response
 *               served from the 30-second cache is counted once.
 *
 * Both are best effort: a failure is logged and never fails a list.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const SURFACES = Object.freeze(['home_recommended', 'home_feed', 'events', 'search', 'tonight', 'app_home', 'app_explore']);
const KINDS = Object.freeze(['impression', 'click', 'purchase']);
const MAX_ITEMS = 60;
const KEEP_DAYS = 180;

// ─── The cap ────────────────────────────────────────────────────────────────

const pending = new Map();   // `${day}|${scope}` → counters

function recordCap(scope, stats) {
  if (!stats) return;
  const day = new Date().toISOString().slice(0, 10);
  const key = `${day}|${scope}`;
  const c = pending.get(key) || { day, scope, responses: 0, capped: 0, before: 0, after: 0 };
  c.responses += 1;
  if (stats.capped) c.capped += 1;
  c.before += stats.listingsBefore || 0;
  c.after += stats.listingsAfter || 0;
  pending.set(key, c);
}

async function flushCap() {
  const batch = [...pending.values()];
  pending.clear();
  for (const c of batch) {
    const { error } = await supabase.rpc('discovery_cap_add', {
      p_day: c.day, p_scope: c.scope, p_responses: c.responses, p_capped: c.capped, p_before: c.before, p_after: c.after,
    });
    if (error) logger.warn({ err: error.message, scope: c.scope }, 'discovery: could not store cap counters');
  }
  return { flushed: batch.length };
}

// ─── Engagement ─────────────────────────────────────────────────────────────

const ROWS = `id, listing_type, category, cover_url, logo_url, description, venue_name, venue_address,
  venue_lat, venue_lng, highlights, city, country, starts_at, ends_at, coming_soon, spam_screen,
  organizers ( trust_score ), event_categories ( label )`;

/**
 * Store one batch from a client. Pure checks first (`clean`), then for
 * impressions the server's own score of each event under `ctx`.
 *
 * @param {object} b  { client, sessionId, surface, sort, context, items: [{ eventId, kind, position }] }
 * @param {{ctx:object, version:string}} tuned  the ranking in force
 */
async function record(b, tuned) {
  const items = clean(b);
  if (!items.length) return { stored: 0 };
  const ids = [...new Set(items.map((i) => i.eventId))];
  const { data: rows, error } = await supabase.from('events').select(ROWS).in('id', ids).eq('status', 'published');
  if (error) throw new Error(error.message);
  const byId = new Map((rows || []).map((r) => [r.id, r]));
  const prices = await require('../controllers/discoveryController').lowestTierPrices(rows || []).catch(() => new Map());

  const now = Date.now();
  const out = [];
  for (const it of items) {
    const row = byId.get(it.eventId);
    if (!row) continue;   // not public: nothing to learn, and no row to point at
    const base = {
      session_id: b.sessionId,
      client: b.client,
      surface: b.surface,
      sort: b.sort,
      kind: it.kind,
      event_id: row.id,
      listing_type: row.listing_type,
      is_free: row.listing_type === 'ticketed' ? prices.get(row.id) === 0 : null,
      position: Number.isInteger(it.position) ? it.position : null,
      ranking_version: b.sort === 'recommended' ? tuned.version : null,
    };
    if (it.kind === 'impression') {
      const ctx = { ...tuned.ctx, now };
      const { score, parts } = ranking.scoreEvent(row, ctx);
      base.score = score;
      base.parts = parts;
      base.reasons = ranking.reasons(row, parts, ctx).map((r) => r.code);
    }
    out.push(base);
  }
  if (!out.length) return { stored: 0 };
  const { error: insertError } = await supabase.from('discovery_events').insert(out);
  if (insertError) throw new Error(insertError.message);
  return { stored: out.length };
}

/** The batch as stored, or [] — anything malformed is dropped, never guessed at. Pure. */
function clean(b) {
  if (!b || typeof b !== 'object') return [];
  if (!['web', 'app'].includes(b.client)) return [];
  if (typeof b.sessionId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(b.sessionId)) return [];
  if (!SURFACES.includes(b.surface) || !['recommended', 'date'].includes(b.sort)) return [];
  if (!Array.isArray(b.items)) return [];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return b.items.slice(0, MAX_ITEMS)
    .filter((i) => i && uuid.test(String(i.eventId)) && KINDS.includes(i.kind))
    .map((i) => ({
      eventId: String(i.eventId).toLowerCase(),
      kind: i.kind,
      position: Number.isInteger(i.position) && i.position >= 0 && i.position <= 1000 ? i.position : null,
    }));
}

/** The context the client's list was ranked with, rebuilt from what it sends. Pure. */
function contextFrom(c = {}) {
  const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
  const prefer = String(c.prefer || '').split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9_]+$/.test(s)).slice(0, 5);
  return {
    prefer,
    where: {
      lat: num(c.nearLat),
      lng: num(c.nearLng),
      city: typeof c.nearCity === 'string' && c.nearCity.trim() ? c.nearCity.trim().slice(0, 120) : null,
      country: typeof c.nearCountry === 'string' && /^[A-Za-z]{2}$/.test(c.nearCountry) ? c.nearCountry.toUpperCase() : null,
    },
  };
}

// ─── Report and retention ───────────────────────────────────────────────────

async function report(days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data, error } = await supabase.rpc('discovery_report', { p_since: since });
  if (error) throw new Error(error.message);
  return { ...data, days, verdicts: verdicts(data || {}) };
}

/**
 * Plain-language readings of the numbers, for the admin page. Pure. Each says
 * what it found and how sure it can be; below MIN impressions it says there
 * is not enough yet rather than drawing a line through noise.
 */
const MIN = 300;

function verdicts(r) {
  const out = [];
  const kinds = Array.isArray(r.kinds) ? r.kinds : [];
  const sum = (rows, f) => rows.reduce((s, x) => s + Number(x[f] || 0), 0);
  const freeRows = (sort) => kinds.filter((k) => k.free_interested && k.sort === sort && k.kind_of_event !== 'paid');
  const ctr = (rows) => {
    const imp = sum(rows, 'impressions');
    return imp >= MIN ? sum(rows, 'clicks') / imp : null;
  };

  // 1. Do people who want free events find them less in recommended order?
  const recCtr = ctr(freeRows('recommended'));
  const dateCtr = ctr(freeRows('date'));
  if (recCtr === null || dateCtr === null) {
    out.push({ key: 'free_ctr', tone: 'neutral', text: `Not enough data yet to compare how people who like free events respond to free events in recommended and date order (needs ${MIN} impressions of each).` });
  } else if (recCtr < dateCtr * 0.8) {
    out.push({ key: 'free_ctr', tone: 'warning', text: `People who like free events open free events ${Math.round((1 - recCtr / dateCtr) * 100)}% less often in recommended order than in date order. The cap may be keeping free events out of their sight: try raising the share, or watch this for another week.` });
  } else {
    out.push({ key: 'free_ctr', tone: 'good', text: 'People who like free events open free events about as often in recommended order as in date order. No sign that the cap is hurting them.' });
  }

  // 2. Are free events they open buried low in the list?
  const recClicks = freeRows('recommended').filter((k) => Number(k.clicks) > 0);
  const avgPos = recClicks.length
    ? recClicks.reduce((s, k) => s + Number(k.avg_click_position || 0) * Number(k.clicks), 0) / sum(recClicks, 'clicks')
    : null;
  if (avgPos !== null && sum(recClicks, 'clicks') >= 30 && avgPos > 12) {
    out.push({ key: 'free_depth', tone: 'warning', text: `Free events opened from recommended lists sat at place ${avgPos.toFixed(1)} on average: people are scrolling past ticketed events to reach them.` });
  }

  // 3. How often the cap actually changes a list.
  for (const c of Array.isArray(r.cap) ? r.cap : []) {
    const n = Number(c.responses || 0);
    if (n < 50) continue;
    const share = Number(c.capped || 0) / n;
    const moved = Number(c.listings_before || 0) - Number(c.listings_after || 0);
    out.push({
      key: `cap_${c.scope}`,
      tone: share > 0.5 ? 'warning' : 'neutral',
      text: `${c.scope === 'tonight' ? 'Tonight' : 'Recommended lists'}: the cap changed ${Math.round(share * 100)}% of answers and moved ${moved} free listing${moved === 1 ? '' : 's'} out of the first places.`,
    });
  }
  return out;
}

async function purge() {
  const before = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  const { error } = await supabase.from('discovery_events').delete().lt('at', before);
  if (error) throw new Error(error.message);
  return { before };
}

module.exports = {
  recordCap, flushCap, record, clean, contextFrom, report, verdicts, purge, SURFACES, MAX_ITEMS, KEEP_DAYS,
};
