process.env.SUPABASE_URL ||= 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-placeholder';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ranking = require('../utils/ranking');
const metrics = require('../services/discoveryMetrics');
const tonight = require('../services/tonight');

/**
 * Recommendations, part 2 (2026-12-05): reasons people can read, weights an
 * admin can tune, the engagement log, and watching the free-listing cap.
 */
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-05T12:00:00Z');
const H = 3_600_000;
const ev = (id, over = {}) => ({
  id,
  listing_type: 'ticketed',
  starts_at: new Date(NOW + 48 * H).toISOString(),
  ends_at: new Date(NOW + 51 * H).toISOString(),
  cover_url: 'x',
  description: 'word '.repeat(70),
  venue_name: 'Hall',
  city: 'Toronto',
  country: 'CA',
  category: 'music',
  event_categories: { label: 'Music' },
  organizers: { trust_score: 60 },
  ...over,
});

// ─── Reasons ────────────────────────────────────────────────────────────────

test('reasons say what the visitor gave us: near, their kind of event, soon', () => {
  const ctx = { now: NOW, where: { lat: 43.65, lng: -79.38 }, prefer: ['music'] };
  const row = ev('a', { venue_lat: 43.66, venue_lng: -79.39, starts_at: new Date(NOW + 2 * H).toISOString(), ends_at: new Date(NOW + 5 * H).toISOString() });
  const { parts } = ranking.scoreEvent(row, ctx);
  const r = ranking.reasons(row, parts, ctx);
  assert.ok(r.length <= 2);
  const codes = r.map((x) => x.code);
  assert.ok(codes.includes('nearby') || codes.includes('interest'));
  assert.ok(r.every((x) => typeof x.text === 'string' && x.text.length > 0));
});

test('"You like …" uses the category label; "In <city>" when only a city was given', () => {
  const ctx = { now: NOW, where: { city: 'toronto' }, prefer: ['music'] };
  const row = ev('a', { starts_at: new Date(NOW + 20 * 24 * H).toISOString(), ends_at: new Date(NOW + 20 * 24 * H + H).toISOString() });
  const r = ranking.reasons(row, ranking.scoreEvent(row, ctx).parts, ctx);
  assert.deepEqual(r.map((x) => x.text).sort(), ['In Toronto', 'You like music']);
});

test('quality and host trust are never given as reasons; nothing known → no reasons', () => {
  const row = ev('a', { starts_at: new Date(NOW + 30 * 24 * H).toISOString(), ends_at: new Date(NOW + 30 * 24 * H + H).toISOString() });
  assert.deepEqual(ranking.reasons(row, ranking.scoreEvent(row, { now: NOW }).parts, { now: NOW }), []);
  const src = read('utils/ranking.js');
  const body = src.slice(src.indexOf('function reasons('), src.indexOf('function rankScored('));
  assert.doesNotMatch(body, /trust|quality|spam/i);
});

test('starting soon, this week and on now are said plainly', () => {
  const soon = ev('a', { starts_at: new Date(NOW + H).toISOString(), ends_at: new Date(NOW + 4 * H).toISOString() });
  assert.equal(ranking.reasons(soon, ranking.scoreEvent(soon, { now: NOW }).parts, { now: NOW })[0].text, 'Starts soon');
  const live = ev('b', { starts_at: new Date(NOW - H).toISOString(), ends_at: new Date(NOW + H).toISOString() });
  assert.equal(ranking.reasons(live, ranking.scoreEvent(live, { now: NOW }).parts, { now: NOW })[0].code, 'on_now');
  const week = ev('c', { starts_at: new Date(NOW + 72 * H).toISOString() });
  assert.equal(ranking.reasons(week, ranking.scoreEvent(week, { now: NOW }).parts, { now: NOW })[0].code, 'this_week');
});

// ─── Tunable weights ────────────────────────────────────────────────────────

test('admin weights are normalised; all-zero or nonsense falls back to the defaults', () => {
  const w = ranking.normalizeWeights({ quality: 50, location: 0, timing: 50, interest: 0 });
  assert.equal(w.quality, 0.5);
  assert.equal(w.location, 0);
  assert.deepEqual(ranking.normalizeWeights({ quality: 0, location: 0, timing: 0, interest: 0 }), { ...ranking.WEIGHTS });
  assert.deepEqual(ranking.normalizeWeights({ quality: 'x' }), { ...ranking.WEIGHTS });
});

test('the weights change the order', () => {
  const soonBare = ev('soon', { cover_url: null, description: '', venue_name: null, starts_at: new Date(NOW + H).toISOString(), ends_at: new Date(NOW + 2 * H).toISOString() });
  const laterGood = ev('later', { starts_at: new Date(NOW + 20 * 24 * H).toISOString(), ends_at: new Date(NOW + 20 * 24 * H + H).toISOString() });
  const byTiming = ranking.rank([laterGood, soonBare], { now: NOW, weights: ranking.normalizeWeights({ quality: 0, location: 0, timing: 100, interest: 0 }) });
  const byQuality = ranking.rank([soonBare, laterGood], { now: NOW, weights: ranking.normalizeWeights({ quality: 100, location: 0, timing: 0, interest: 0 }) });
  assert.equal(byTiming[0].id, 'soon');
  assert.equal(byQuality[0].id, 'later');
});

test('the curves are tunable: a longer fade keeps far-off events higher', () => {
  const far = ev('a', { starts_at: new Date(NOW + 30 * 24 * H).toISOString() });
  assert.ok(ranking.timing(far, NOW, { timingDays: 90 }) > ranking.timing(far, NOW, { timingDays: 21 }));
  const row = ev('a', { venue_lat: 43.9, venue_lng: -79.38 });
  assert.ok(ranking.location(row, { lat: 43.65, lng: -79.38 }, { distanceKm: 100 }) > ranking.location(row, { lat: 43.65, lng: -79.38 }, { distanceKm: 10 }));
});

test('the weights are admin settings, validated, with today\'s values as defaults', () => {
  const { SETTING_DEFAULTS, validateSetting } = require('../utils/settingsSchema');
  const d = SETTING_DEFAULTS.discovery;
  assert.deepEqual([d.weight_quality, d.weight_location, d.weight_timing, d.weight_interest, d.timing_days, d.distance_km], [30, 25, 25, 20, 21, 25]);
  assert.equal(validateSetting('discovery', { ...d }).ok, true);
  assert.equal(validateSetting('discovery', { ...d, weight_quality: 500 }).ok, false);
});

// ─── The cap ────────────────────────────────────────────────────────────────

test('capStats counts free listings in the first places before and after the cap', () => {
  const L = (id) => ({ id, listing_type: 'display_only' });
  const T = (id) => ({ id, listing_type: 'ticketed' });
  const before = [L('a'), L('b'), L('c'), T('1'), T('2'), T('3')];
  const after = ranking.balanceMix(before, { maxShare: 0.35 });
  const st = ranking.capStats(before, after, 4);
  assert.equal(st.listingsBefore, 3);
  assert.ok(st.listingsAfter < 3);
  assert.equal(st.capped, true);
  assert.equal(ranking.capStats(before, before, 4).capped, false);
});

test('Tonight reports what the cap changed, without changing its sections', () => {
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ev(`l${i}`, { listing_type: 'display_only', timezone: 'America/Toronto', starts_at: new Date(NOW + (26 + i) * H).toISOString(), ends_at: new Date(NOW + (27 + i) * H).toISOString() })),
    ...Array.from({ length: 20 }, (_, i) => ev(`t${i}`, { timezone: 'America/Toronto', starts_at: new Date(NOW + (26 + i) * H).toISOString(), ends_at: new Date(NOW + (27 + i) * H).toISOString() })),
  ];
  const { groups } = tonight.chooseArea(rows, { now: NOW, balance: { maxShare: 0.35, ctx: { now: NOW } } });
  assert.ok(groups.capReport, 'a cap report');
  assert.ok(groups.capReport.listingsAfter <= groups.capReport.listingsBefore);
  assert.ok(!Object.keys(groups).includes('capReport'), 'not one of the sections');
});

test('the list and Tonight record cap counters; the scheduler stores them', () => {
  assert.match(read('controllers/discoveryController.js'), /discoveryMetrics\.recordCap\('list'/);
  assert.match(read('controllers/tonightController.js'), /discoveryMetrics\.recordCap\('tonight'/);
  const sched = read('services/scheduler.js');
  assert.match(sched, /discovery-cap-flush/);
  assert.match(sched, /discovery-retention/);
});

// ─── The engagement log ─────────────────────────────────────────────────────

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const good = { client: 'web', sessionId: 'abcdef0123456789', surface: 'home_recommended', sort: 'recommended', items: [{ eventId: ID, kind: 'impression', position: 0 }] };

test('a well-formed batch passes; anything malformed is dropped, never guessed', () => {
  assert.equal(metrics.clean(good).length, 1);
  assert.deepEqual(metrics.clean({ ...good, client: 'bot' }), []);
  assert.deepEqual(metrics.clean({ ...good, sessionId: 'short' }), []);
  assert.deepEqual(metrics.clean({ ...good, sessionId: 'has spaces in it!' }), []);
  assert.deepEqual(metrics.clean({ ...good, surface: 'elsewhere' }), []);
  assert.deepEqual(metrics.clean({ ...good, sort: 'random' }), []);
  assert.deepEqual(metrics.clean({ ...good, items: [{ eventId: 'not-a-uuid', kind: 'click' }] }), []);
  assert.deepEqual(metrics.clean({ ...good, items: [{ eventId: ID, kind: 'like' }] }), []);
  assert.equal(metrics.clean({ ...good, items: [{ eventId: ID, kind: 'click', position: -4 }] })[0].position, null);
  assert.equal(metrics.clean({ ...good, items: Array.from({ length: 200 }, () => good.items[0]) }).length, metrics.MAX_ITEMS);
});

test('the ranking context is rebuilt only from safe values', () => {
  const c = metrics.contextFrom({ prefer: 'music,DROP TABLE,comedy', nearLat: '43.6', nearLng: 'x', nearCity: ' Toronto ', nearCountry: 'ca' });
  assert.deepEqual(c.prefer, ['music', 'comedy']);
  assert.equal(c.where.lat, 43.6);
  assert.ok(Number.isNaN(c.where.lng));
  assert.equal(c.where.city, 'Toronto');
  assert.equal(c.where.country, 'CA');
});

test('impressions are scored by the server; nothing personal is stored', () => {
  const src = read('services/discoveryMetrics.js');
  assert.match(src, /ranking\.scoreEvent\(row, ctx\)/);
  const sql = read('../supabase/migrations/20270107090000_discovery_engagement.sql');
  const table = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS discovery_events'), sql.indexOf('CREATE INDEX'));
  assert.doesNotMatch(table, /user_id|email|ip|lat|lng/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON FUNCTION discovery_report/);
});

// ─── Readings for the admin page ────────────────────────────────────────────

const k = (free_interested, kind_of_event, sort, impressions, clicks, avg_click_position = null) => ({
  free_interested, kind_of_event, sort, impressions, clicks, avg_click_position,
});

test('too little data says so instead of drawing a conclusion', () => {
  const v = metrics.verdicts({ kinds: [k(true, 'listing', 'recommended', 10, 1), k(true, 'listing', 'date', 10, 2)] });
  assert.equal(v[0].key, 'free_ctr');
  assert.equal(v[0].tone, 'neutral');
  assert.match(v[0].text, /Not enough data/);
});

test('free-event lovers opening free events far less in recommended order is flagged', () => {
  const v = metrics.verdicts({ kinds: [k(true, 'listing', 'recommended', 1000, 20), k(true, 'listing', 'date', 1000, 60)] });
  assert.equal(v[0].tone, 'warning');
  assert.match(v[0].text, /67% less often/);
});

test('similar rates read as no sign of harm; deep clicks and a busy cap are flagged', () => {
  const v = metrics.verdicts({
    kinds: [k(true, 'listing', 'recommended', 1000, 55, 18), k(true, 'listing', 'date', 1000, 60)],
    cap: [{ scope: 'list', responses: 100, capped: 70, listings_before: 300, listings_after: 180 }],
  });
  assert.equal(v.find((x) => x.key === 'free_ctr').tone, 'good');
  assert.ok(v.some((x) => x.key === 'free_depth' && x.tone === 'warning'));
  const cap = v.find((x) => x.key === 'cap_list');
  assert.equal(cap.tone, 'warning');
  assert.match(cap.text, /70%/);
  assert.match(cap.text, /120 free listings/);
});

test('routes: an unauthenticated, limited beacon; interests need sign-in; the report is admin-only', () => {
  assert.match(read('routes/publicRoutes.js'), /'\/discovery\/events',\s*makeLimiter/);
  assert.match(read('routes/meRoutes.js'), /router\.get\('\/interests'/);
  assert.match(read('routes/admin/index.js'), /router\.get\('\/discovery\/report'/);
});
