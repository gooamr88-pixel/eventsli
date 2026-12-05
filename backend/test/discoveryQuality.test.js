process.env.SUPABASE_URL ||= 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-placeholder';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const trust = require('../utils/trustScore');
const spam = require('../utils/spamSignals');
const ranking = require('../utils/ranking');
const L = require('../utils/appListings');

/**
 * Discovery quality (2026-12-05): host trust, the spam check, the recommended
 * order, the free/ticketed balance and the listing → tickets path.
 */
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const NOW = Date.parse('2026-12-05T12:00:00Z');
const DAY = 86_400_000;

// ─── Trust ──────────────────────────────────────────────────────────────────

test('a new host starts as "new", not as bad', () => {
  const t = trust.computeTrust({ accountAgeDays: 3 });
  assert.equal(t.score, 30);
  assert.equal(t.level, 'new');
});

test('a host with a good record becomes trusted', () => {
  const t = trust.computeTrust({ accountAgeDays: 400, published: 6, paidOrders: 40, payoutsEnabled: true });
  assert.ok(t.score >= trust.TRUSTED_AT, `score ${t.score}`);
  assert.equal(t.level, 'trusted');
  assert.ok(t.reasons.some((r) => r.includes('published')));
});

test('rejections, take-downs and upheld reports bring trust down', () => {
  const t = trust.computeTrust({ accountAgeDays: 60, published: 1, rejectedRecent: 2, suspended: 1 });
  assert.equal(t.level, 'risky');
  assert.equal(trust.computeTrust({ accountAgeDays: 10, reportsUpheld: 1 }).score, 10);
});

test('a banned host is 0 and the score stays within 0–100', () => {
  assert.deepEqual(trust.computeTrust({ banned: true, published: 50 }).score, 0);
  assert.equal(trust.computeTrust({ published: 100, paidOrders: 9999, payoutsEnabled: true, accountAgeDays: 9999 }).score <= 100, true);
  assert.equal(trust.computeTrust({ rejectedRecent: 20 }).score, 0);
});

test('trust sets the app limits: more room when trusted, less when risky', () => {
  const trusted = trust.limitsFor('trusted', L.LIMITS);
  const risky = trust.limitsFor('risky', L.LIMITS);
  assert.equal(trusted.NEW_PER_DAY, L.LIMITS.NEW_PER_DAY * 2);
  assert.ok(risky.WAITING < L.LIMITS.WAITING);
  assert.deepEqual(trust.limitsFor('new', L.LIMITS), L.LIMITS);
  // and the checks use them
  const counts = { newToday: L.LIMITS.NEW_PER_DAY, waiting: 0, live: 0 };
  assert.equal(L.canCreate(counts).ok, false);
  assert.equal(L.canCreate(counts, trusted).ok, true);
  assert.equal(L.canSubmit({ waiting: 1, live: 0 }, risky).ok, false);
});

// ─── Spam ───────────────────────────────────────────────────────────────────

test('an ordinary event is clean', () => {
  const r = spam.screen({
    title: 'Winter Book Fair',
    description: 'Local publishers, readings for children every hour and a quiet reading room upstairs. Free entry, all ages welcome.',
  }, { sameTitleByHost: 0, sameTextElsewhere: 0, postsLastHour: 1, accountAgeDays: 40, trustLevel: 'new' });
  assert.equal(r.level, 'clean');
  assert.deepEqual(r.signals, []);
});

test('an advert dressed as an event is likely spam, with reasons', () => {
  const r = spam.screen({
    title: 'EARN BIG MONEY FAST WWW.CASH-NOW.XYZ',
    description: 'Click here to make money with crypto. WhatsApp me. Visit a.com b.com c.com today!!!!',
  });
  assert.equal(r.level, 'likely');
  const keys = r.signals.map((s) => s.key);
  for (const k of ['link_in_title', 'many_links', 'contact_off_platform', 'sales_phrases', 'shouting']) {
    assert.ok(keys.includes(k), `missing ${k}`);
  }
  assert.ok(r.signals.every((s) => typeof s.reason === 'string' && s.reason.length > 0));
  assert.ok(r.score <= 100);
});

test('a phone number in the title counts, a year or a time does not', () => {
  assert.ok(spam.textSignals({ title: 'Call +1 416 555 0199 for tickets' }).some((s) => s.key === 'contact_in_title'));
  assert.ok(!spam.textSignals({ title: 'New Year 2027 Gala at 20:30' }).some((s) => s.key === 'contact_in_title'));
});

test('context: duplicates, copied text and bursts add up', () => {
  const r = spam.screen({ title: 'Market', description: 'x' }, { sameTitleByHost: 1, sameTextElsewhere: 2, postsLastHour: 5 });
  assert.equal(r.level, 'likely');
  assert.equal(spam.screen({ title: 'Market' }, { trustLevel: 'risky' }).signals[0].key, 'risky_host');
});

test('title and text fingerprints ignore case and punctuation', () => {
  assert.equal(spam.titleKey('Big Book Fair!!'), spam.titleKey('big  book fair'));
  assert.equal(spam.textKey('too short'), null);
  assert.ok(spam.textKey('A long enough description of an event that people might copy.'));
});

// ─── Ranking ────────────────────────────────────────────────────────────────

const ev = (id, over = {}) => ({
  id,
  listing_type: 'ticketed',
  starts_at: new Date(NOW + 2 * DAY).toISOString(),
  ends_at: new Date(NOW + 2 * DAY + 3 * 3_600_000).toISOString(),
  cover_url: 'https://x/c.jpg',
  description: 'word '.repeat(70),
  venue_name: 'Hall',
  city: 'Toronto',
  country: 'CA',
  category: 'music',
  organizers: { trust_score: 60 },
  spam_screen: null,
  ...over,
});

test('a well-made event outranks a bare one at the same time', () => {
  const ranked = ranking.rank([ev('bare', { cover_url: null, description: '', venue_name: null }), ev('good')], { now: NOW });
  assert.deepEqual(ranked.map((r) => r.id), ['good', 'bare']);
});

test('spam signals and low trust push an event down', () => {
  const ranked = ranking.rank([
    ev('spammy', { spam_screen: { level: 'likely' } }),
    ev('risky', { organizers: { trust_score: 5 } }),
    ev('fine'),
  ], { now: NOW });
  assert.equal(ranked[0].id, 'fine');
  assert.equal(ranked[2].id, 'spammy');
});

test('sooner beats far off; place and interests count when given', () => {
  const soon = ev('soon');
  const later = ev('later', { starts_at: new Date(NOW + 90 * DAY).toISOString(), ends_at: new Date(NOW + 90 * DAY + 3_600_000).toISOString() });
  assert.equal(ranking.rank([later, soon], { now: NOW })[0].id, 'soon');

  const here = ev('here');
  const away = ev('away', { city: 'Montreal' });
  assert.equal(ranking.rank([away, here], { now: NOW, where: { city: 'toronto' } })[0].id, 'here');

  const comedy = ev('comedy', { category: 'comedy' });
  assert.equal(ranking.rank([ev('music'), comedy], { now: NOW, prefer: ['comedy'] })[0].id, 'comedy');
});

test('a part with nothing to go on shares its weight out, never guesses', () => {
  const r = ranking.scoreEvent(ev('a'), { now: NOW });
  assert.equal(r.parts.location, null);
  assert.equal(r.parts.interest, null);
  assert.ok(r.score > 0 && r.score <= 1);
});

test('distance falls off smoothly', () => {
  const near = ranking.location(ev('a', { venue_lat: 43.65, venue_lng: -79.38 }), { lat: 43.65, lng: -79.38 });
  const far = ranking.location(ev('a', { venue_lat: 45.5, venue_lng: -73.57 }), { lat: 43.65, lng: -79.38 });
  assert.equal(near, 1);
  assert.ok(far < 0.1);
});

// ─── Balance ────────────────────────────────────────────────────────────────

const listing = (id) => ({ id, listing_type: 'display_only' });
const ticket = (id) => ({ id, listing_type: 'ticketed' });

test('listings never take more than their share of any top slice while tickets remain', () => {
  // The rank order says eight listings first.
  const rows = [...Array.from({ length: 8 }, (_, i) => listing(`l${i}`)), ...Array.from({ length: 8 }, (_, i) => ticket(`t${i}`))];
  const out = ranking.balanceMix(rows, { maxShare: 0.35 });
  assert.equal(out.length, rows.length);
  let tickets = 8;
  for (let n = 1; n <= out.length; n += 1) {
    const slice = out.slice(0, n);
    const used = slice.filter((r) => r.listing_type === 'display_only').length;
    const ticketsLeft = tickets - slice.filter((r) => r.listing_type === 'ticketed').length;
    if (ticketsLeft > 0) assert.ok(used <= Math.max(1, Math.floor(n * 0.35)), `slice ${n}: ${used} listings`);
  }
  // Nothing is lost, and the best listing still shows at the top.
  assert.equal(out[0].id, 'l0');
  tickets = 0;
});

test('with no ticketed events the listings are shown in full, in order', () => {
  const rows = [listing('a'), listing('b'), listing('c')];
  assert.deepEqual(ranking.balanceMix(rows).map((r) => r.id), ['a', 'b', 'c']);
});

test('balance keeps the rank order where the share is not broken', () => {
  const rows = [ticket('t1'), listing('l1'), ticket('t2'), ticket('t3'), listing('l2')];
  assert.deepEqual(ranking.balanceMix(rows, { maxShare: 0.5 }).map((r) => r.id), ['t1', 'l1', 't2', 't3', 'l2']);
});

test('Tonight: listings keep to their share of a section, the best ones stay, time order holds', () => {
  const items = [
    ...Array.from({ length: 6 }, (_, i) => ev(`l${i}`, { listing_type: 'display_only', cover_url: i === 5 ? 'x' : null, description: i === 5 ? 'word '.repeat(80) : '' })),
    ...Array.from({ length: 6 }, (_, i) => ev(`t${i}`)),
  ];
  const kept = ranking.capListings(items, { cap: 8, maxShare: 0.25, ctx: { now: NOW } });
  assert.equal(kept.length, 8);
  const listings = kept.filter((x) => x.listing_type === 'display_only');
  assert.equal(listings.length, 2);                      // max(ceil(8 × .25), 8 − 6) = 2
  assert.ok(listings.some((x) => x.id === 'l5'));        // the well-made one
  assert.deepEqual(kept.map((x) => x.id), items.filter((x) => kept.includes(x)).map((x) => x.id));
  // Few tickets: listings fill the rest of the section.
  const fewTickets = ranking.capListings([...items.slice(0, 6), items[6]], { cap: 8, maxShare: 0.25 });
  assert.equal(fewTickets.length, 7);
});

// ─── Listing → tickets ──────────────────────────────────────────────────────

const conversion = require('../services/listingConversion');
const live = {
  id: 'L1', organizer_id: 'O1', title: 'Jazz Night', status: 'published', listing_type: 'display_only',
  ends_at: new Date(Date.now() + 5 * DAY).toISOString(), starts_at: new Date(Date.now() + 4 * DAY).toISOString(),
  timezone: 'America/Toronto', city: 'Toronto', country: 'CA', cover_url: 'https://x/c.jpg', converted_to: null,
};

test('only a live, upcoming, not-yet-moved listing can start selling tickets', () => {
  assert.equal(conversion.refusal(live), null);
  assert.equal(conversion.refusal(null).code, 'NOT_FOUND');
  assert.match(conversion.refusal({ ...live, listing_type: 'ticketed' }).message, /already sells/);
  assert.match(conversion.refusal({ ...live, status: 'draft' }).message, /live listing/);
  assert.match(conversion.refusal({ ...live, converted_to: 'E2' }).message, /already moved/);
  assert.match(conversion.refusal({ ...live, ends_at: new Date(Date.now() - DAY).toISOString() }).message, /over/);
});

test('the ticketed copy is a draft, ticketed, linked, and does not own the listing\'s picture', () => {
  const d = conversion.draftFrom(live, { slug: 'jazz-night-tickets', currency: 'CAD', financials: { commission_pct: 5 } });
  assert.equal(d.status, 'draft');
  assert.equal(d.listing_type, 'ticketed');
  assert.equal(d.converted_from, 'L1');
  assert.equal(d.created_via, 'dashboard');
  assert.equal(d.cover_url, live.cover_url);
  assert.equal(d.cover_path, null);
  assert.equal(d.accepts_stripe, false);
  assert.equal(d.commission_pct, 5);
});

test('a ticketed version of a listing always waits for an admin; approval retires the listing', () => {
  const ec = read('controllers/eventController.js');
  assert.match(ec, /heldForConversion = [^;]*event\.converted_from/);
  assert.match(ec, /!heldForConversion && !\(await publishing\.requiresApproval\(\)\)/);
  assert.match(read('services/submissionService.js'), /SUBMIT_SELECT = [^`]*`[^`]*converted_from`/);
  assert.match(read('controllers/admin/approvalController.js'), /listingConversion\.completeOnApprove\(event\.id\)/);
  assert.match(read('controllers/discoveryController.js'), /EVENT_MOVED/);
});

test('"likely spam" is held whatever the approval switch says', () => {
  const ec = read('controllers/eventController.js');
  assert.match(ec, /heldForSpam = !heldForContent && spam\.level === 'likely'/);
  assert.match(ec, /const direct = !heldForContent && !heldForSpam/);
});

test('app listings auto-publish only for trusted hosts with clean checks, when switched on', () => {
  const c = read('controllers/appListingController.js');
  assert.match(c, /const live = !heldForContent\s*&& spam\.level === 'clean'\s*&& Number\(hostTrust\.score\) >= TRUSTED_AT\s*&& await discoverySettings\.autoPublishTrusted\(\)/);
  const { SETTING_DEFAULTS } = require('../utils/settingsSchema');
  assert.equal(SETTING_DEFAULTS.app_listings.auto_publish_trusted, false);
  assert.equal(SETTING_DEFAULTS.discovery.listing_share_pct, 35);
});

test('ranking inputs are read but never sent to the public', () => {
  const d = read('controllers/discoveryController.js');
  assert.match(d, /organizers \( display_name, country, trust_score \)/);
  assert.match(d, /spam_screen/);
  const shape = d.slice(d.indexOf('function shape('), d.indexOf('function shape(') + 6000);
  assert.doesNotMatch(shape, /trust_score|spam_screen|trustScore|spamScreen/);
});

test('the migration adds what the code reads', () => {
  const sql = read('../supabase/migrations/20270106090000_discovery_quality.sql');
  for (const col of ['trust_score', 'trust_level', 'trust_factors', 'trust_computed_at', 'spam_screen', 'converted_from', 'converted_to']) {
    assert.match(sql, new RegExp(col));
  }
});
