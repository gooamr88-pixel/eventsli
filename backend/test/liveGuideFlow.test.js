/**
 * ─────────────────────────────────────────────────────────────────────────────
 * LIVE GUIDE, END TO END OVER HTTP (2026-12-04 final review).
 *
 * The real routers, validators, controllers and services — organizer, admin,
 * ticket holder and public — answering real HTTP requests, in the order the
 * product uses them. Only two things are stand-ins:
 *
 *   the database   test/helpers/fakeSupabase.js, in memory
 *   sign-in        an `x-test-user` header instead of a session cookie, with
 *                  the same role and event-ownership rules as middleware/auth
 *
 * So this proves the flows, the permissions and the wiring, and runs anywhere
 * (no Docker). It does NOT prove the migration's SQL: the real-database twin
 * is test/integration/liveGuide.test.js, which CI runs on `supabase start`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.IP_HASH_SALT = process.env.IP_HASH_SALT || 'test-salt';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-that-is-long-enough-for-tests';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { makeFake } = require('./helpers/fakeSupabase');

// ── The world ────────────────────────────────────────────────────────────────
const H = 3_600_000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const ORG_A = id(1); const ORG_B = id(2);
const EV = id(10); const EV_SOLD = id(11); const EV_US = id(12); const EV_FREE = id(13); const EV_PRIVATE = id(14);
const USERS = {
  orgA: { id: id(101), email: 'owner-a@example.test', roles: ['organizer'], access: { organizerId: ORG_A, isAdmin: false } },
  orgB: { id: id(102), email: 'owner-b@example.test', roles: ['organizer'], access: { organizerId: ORG_B, isAdmin: false } },
  admin: { id: id(103), email: 'admin@example.test', roles: ['admin'], access: { organizerId: null, isAdmin: true } },
  buyer: { id: id(104), email: 'buyer@example.test', roles: ['attendee'], access: {} },
  guest: { id: id(105), email: 'guest@example.test', roles: ['attendee'], access: {} },
  gifted: { id: id(106), email: 'friend@example.test', roles: ['attendee'], access: {} },
  stranger: { id: id(107), email: 'nobody@example.test', roles: ['attendee'], access: {} },
};

const START = NOW + 2 * H;          // tonight, in two hours
const END = START + 4 * H;
const cairo = (over) => ({
  status: 'published', is_private: false, coming_soon: false, listing_type: 'ticketed', purchase_mode: 'online',
  admission_type: 'general', timezone: 'Africa/Cairo', country: 'EG', city: 'Cairo', currency: 'EGP',
  venue_name: 'Cairo Opera House', venue_lat: 30.0425, venue_lng: 31.2243, category: 'music',
  organizers: { display_name: 'Nile Nights' }, event_categories: { label: 'Music' },
  ...over,
});

const fake = makeFake({
  organizers: [
    { id: ORG_A, display_name: 'Nile Nights', slug: 'nile-nights', is_banned: false },
    { id: ORG_B, display_name: 'Other Org', slug: 'other-org', is_banned: false },
  ],
  events: [
    cairo({ id: EV, slug: 'oud-night', title: 'Oud Night', organizer_id: ORG_A, starts_at: iso(START), ends_at: iso(END) }),
    cairo({ id: EV_SOLD, slug: 'sold-out', title: 'Sold Out Show', organizer_id: ORG_B, starts_at: iso(START + H), ends_at: iso(END + H) }),
    cairo({ id: EV_FREE, slug: 'free-talk', title: 'Free Talk', organizer_id: ORG_B, starts_at: iso(START + 30 * 60_000), ends_at: iso(END) }),
    cairo({ id: EV_PRIVATE, slug: 'wedding', title: 'Private Wedding', organizer_id: ORG_B, is_private: true, starts_at: iso(START), ends_at: iso(END) }),
    {
      ...cairo({ id: EV_US, slug: 'alex-va', title: 'Alexandria VA Show', organizer_id: ORG_B, starts_at: iso(START), ends_at: iso(END) }),
      city: 'Alexandria', country: 'US', timezone: 'America/New_York', currency: 'USD', venue_lat: 38.8, venue_lng: -77.05,
    },
  ],
  ticket_tiers: [
    { id: id(201), event_id: EV, price_cents: 25000, quantity: 100, sold_count: 90, is_hidden: false },
    { id: id(202), event_id: EV_SOLD, price_cents: 10000, quantity: 50, sold_count: 50, is_hidden: false },
    { id: id(203), event_id: EV_FREE, price_cents: 0, quantity: 200, sold_count: 10, is_hidden: false },
    { id: id(204), event_id: EV_US, price_cents: 3000, quantity: 100, sold_count: 0, is_hidden: false },
    // A hidden free type (comps) must not make the event "Free".
    { id: id(205), event_id: EV, price_cents: 0, quantity: 10, sold_count: 0, is_hidden: true },
  ],
  orders: [
    { id: id(301), event_id: EV, status: 'paid', user_id: USERS.buyer.id, guest_email: null },
    { id: id(302), event_id: EV, status: 'paid', user_id: null, guest_email: USERS.guest.email },
    { id: id(303), event_id: EV, status: 'voided', user_id: USERS.stranger.id, guest_email: null },
  ],
  tickets: [
    { id: id(401), event_id: EV, order_id: id(301), attendee_email: USERS.gifted.email, transfer_count: 1 },
  ],
  event_schedule: [],
});

// ── Stand-ins wired BEFORE the routers load ──────────────────────────────────
function stub(rel, exports) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('config/supabase.js', { supabase: fake.supabase });

const userFrom = (req) => USERS[req.get('x-test-user')] || null;
const deny = (res, status, error) => res.status(status).json({ success: false, error, message: error });
stub('middleware/auth.js', {
  requireAuth(req, res, next) { req.user = userFrom(req); return req.user ? next() : deny(res, 401, 'UNAUTHORIZED'); },
  optionalAuth(req, _res, next) { req.user = userFrom(req); next(); },
  requireRole: (...roles) => (req, res, next) => (req.user && (req.user.roles.some((r) => roles.flat().includes(r)) || req.user.access.isAdmin) ? next() : deny(res, 403, 'FORBIDDEN')),
  requireActiveOrganizer: (req, res, next) => next(),
  // Same rule as middleware/auth verifyEventOwner: admins reach any event,
  // an organizer only their own — and someone else's reads as "not found".
  async verifyEventOwner(req, res, next) {
    if (req.user?.access?.isAdmin) return next();
    const { data: ev } = await fake.supabase.from('events').select('id, organizer_id').eq('id', req.params.eventId).maybeSingle();
    if (!ev || ev.organizer_id !== req.user?.access?.organizerId) return deny(res, 404, 'EVENT_NOT_FOUND');
    req.event = ev;
    return next();
  },
  extractToken: () => null,
});

let server; let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/events', require('../routes/eventRoutes'));
  app.use('/tickets', require('../routes/ticketRoutes'));
  app.use('/admin', require('../routes/admin'));
  app.use('/public', require('../routes/publicRoutes'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(500).json({ success: false, error: 'INTERNAL', message: err.message }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function call(who, method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(who ? { 'x-test-user': who } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const guideOf = (r) => r.body?.data?.guide;
const publicGuide = () => require('../services/eventContentService').publicBundle(EV).then((b) => b.dayGuide);

const GOOD = {
  doorsOpenAt: iso(START - H),
  lastEntryAt: iso(START + 2 * H),
  arriveEarlyMinutes: 30,
  entrance: 'Gate 3, by the fountain', entranceAr: 'البوابة ٣، بجانب النافورة',
  dressCode: 'Smart casual',
  facts: { familySeating: true, prayerArea: true, minAge: 12, parking: 'paid', unknownKey: true },
  tips: [{ text: 'Doors are busiest at 7:30, come early.' }, { text: 'Bring a light jacket for the garden.', textAr: 'أحضر سترة خفيفة للحديقة.' }],
};

// ── 1. The organizer writes the guide ─────────────────────────────────────────

test('organizer: a tip built around alcohol is refused with the word named (422 CONTENT_RULE)', async () => {
  const r = await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, tips: [{ text: 'Happy hour: two beers for one at the bar.' }] });
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'CONTENT_RULE');
  assert.ok(r.body.meta.hits.length >= 1);
  assert.equal(guideOf(await call('orgA', 'GET', `/events/${EV}/day-guide`)).empty, true, 'nothing was stored');
});

test('organizer: doors 13 hours early is refused, naming the field', async () => {
  const r = await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, doorsOpenAt: iso(START - 13 * H) });
  assert.equal(r.status, 400);
  assert.equal(r.body.meta.field, 'doorsOpenAt');
});

test('organizer: another organizer cannot read or write this guide (404)', async () => {
  assert.equal((await call('orgB', 'PUT', `/events/${EV}/day-guide`, GOOD)).status, 404);
  assert.equal((await call('orgB', 'GET', `/events/${EV}/day-guide`)).status, 404);
  assert.equal((await call('buyer', 'GET', `/events/${EV}/day-guide`)).status, 403);
});

test('organizer: saves the guide; unknown facts are dropped; the public page shows it', async () => {
  const r = await call('orgA', 'PUT', `/events/${EV}/day-guide`, GOOD);
  assert.equal(r.status, 200);
  const g = guideOf(r);
  assert.equal(g.tips.length, 2);
  assert.equal(g.facts.unknownKey, undefined);
  assert.equal(g.entrance.ar, GOOD.entranceAr);
  assert.equal(g.hidden, null);
  const pub = await publicGuide();
  assert.equal(pub.tips.length, 2);
  assert.equal(pub.doorsOpenAt, GOOD.doorsOpenAt);
});

test('organizer: edits a published tip and removes another — the change is live at once', async () => {
  const r = await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, tips: [{ text: 'Doors are busiest at 7:30. Come by 7.' }] });
  assert.equal(r.status, 200);
  const pub = await publicGuide();
  assert.deepEqual(pub.tips.map((t) => t.text), ['Doors are busiest at 7:30. Come by 7.']);
  // …and can remove every tip.
  await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, tips: [] });
  assert.equal((await publicGuide()).tips.length, 0);
  await call('orgA', 'PUT', `/events/${EV}/day-guide`, GOOD);
});

// ── 2. The ticket holder's Event Day page ────────────────────────────────────

test('holder: the buyer, a guest buyer and someone given a ticket all get the Event Day page', async () => {
  for (const who of ['buyer', 'guest', 'gifted']) {
    const r = await call(who, 'GET', `/tickets/events/${EV}/day`);
    assert.equal(r.status, 200, who);
    assert.equal(r.body.data.event.id, EV);
    assert.equal(r.body.data.guide.entrance.en, GOOD.entrance);
    assert.equal(r.body.data.guide.doorsOpenAt, GOOD.doorsOpenAt);
  }
});

test('holder: no ticket, a voided order, or no sign-in — no page, and no hint the event exists', async () => {
  assert.equal((await call('stranger', 'GET', `/tickets/events/${EV}/day`)).status, 404);
  assert.equal((await call(null, 'GET', `/tickets/events/${EV}/day`)).status, 401);
  assert.equal((await call('buyer', 'GET', '/tickets/events/not-a-uuid/day')).status, 400);
});

// ── 3. An admin takes it down at once ────────────────────────────────────────

test('admin: hides the guide — the public page and every holder lose it on the next read', async () => {
  const short = await call('admin', 'POST', `/admin/events/${EV}/day-guide/hide`, { reason: '' });
  assert.equal(short.status, 400, 'a reason is required');
  assert.equal((await call('orgA', 'POST', `/admin/events/${EV}/day-guide/hide`, { reason: 'nope' })).status, 403, 'organizers cannot');

  const r = await call('admin', 'POST', `/admin/events/${EV}/day-guide/hide`, { reason: 'Misleading parking information' });
  assert.equal(r.status, 200);
  assert.equal((await publicGuide()).empty, true);
  const holder = await call('buyer', 'GET', `/tickets/events/${EV}/day`);
  assert.equal(holder.body.data.guide.empty, true);
  assert.equal(holder.body.data.guide.hidden, null, 'holders are not told why');

  // The organizer still sees it, with the reason…
  const own = guideOf(await call('orgA', 'GET', `/events/${EV}/day-guide`));
  assert.equal(own.hidden.reason, 'Misleading parking information');
  assert.equal(own.tips.length, 2);
  // …and saving a correction does not bring it back by itself.
  const fixed = await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, facts: { ...GOOD.facts, parking: 'street' } });
  assert.equal(fixed.status, 200);
  assert.ok(guideOf(fixed).hidden);
  assert.equal((await publicGuide()).empty, true);

  const audit = fake.db.admin_audit.filter((a) => a.action === 'day_guide.hidden');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actor_id, USERS.admin.id);
});

test('admin: shows it again after checking', async () => {
  const r = await call('admin', 'POST', `/admin/events/${EV}/day-guide/show`);
  assert.equal(r.status, 200);
  const pub = await publicGuide();
  assert.equal(pub.empty, false);
  assert.equal(pub.facts.parking, 'street');
});

test('admin: removes one tip, the rest kept; a tip changed meanwhile is not the one removed (409)', async () => {
  const stale = await call('admin', 'DELETE', `/admin/events/${EV}/day-guide/tips/0`, { expected: 'Something the organizer has since rewritten' });
  assert.equal(stale.status, 409);
  const r = await call('admin', 'DELETE', `/admin/events/${EV}/day-guide/tips/0`, { expected: GOOD.tips[0].text });
  assert.equal(r.status, 200);
  assert.deepEqual(guideOf(r).tips.map((t) => t.text), [GOOD.tips[1].text]);
  assert.deepEqual((await publicGuide()).tips.map((t) => t.text), [GOOD.tips[1].text]);
  assert.ok(fake.db.admin_audit.some((a) => a.action === 'day_guide.tip_removed' && a.payload.tip.text === GOOD.tips[0].text));
  assert.equal((await call('admin', 'DELETE', `/admin/events/${EV}/day-guide/tips/7`)).status, 404);
});

test('admin: hiding an event with no guide says so (404)', async () => {
  assert.equal((await call('admin', 'POST', `/admin/events/${EV_FREE}/day-guide/hide`, { reason: 'test reason' })).status, 404);
});

// ── 4. The event changes ─────────────────────────────────────────────────────

test('postponed: the old doors time and old programme are not shown; the organizer is told', async () => {
  fake.db.event_schedule.push(
    { id: id(501), event_id: EV, starts_at: iso(START + H), ends_at: null, title: 'Headliner (old date)', location: null, sort_order: 1 },
    { id: id(502), event_id: EV, starts_at: null, ends_at: null, title: 'Untimed: meet the band', location: null, sort_order: 2 },
  );
  const ev = fake.db.events.find((e) => e.id === EV);
  ev.starts_at = iso(START + 7 * 24 * H);
  ev.ends_at = iso(END + 7 * 24 * H);

  const r = await call('buyer', 'GET', `/tickets/events/${EV}/day`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.event.startsAt, ev.starts_at);
  assert.equal(r.body.data.guide.doorsOpenAt, null);
  assert.equal(r.body.data.guide.lastEntryAt, null);
  assert.equal(r.body.data.guide.timesOutdated, true);
  assert.equal(r.body.data.guide.entrance.en, GOOD.entrance, 'the rest of the guide stays');
  assert.deepEqual(r.body.data.schedule.map((s) => s.title), ['Untimed: meet the band']);

  assert.equal(guideOf(await call('orgA', 'GET', `/events/${EV}/day-guide`)).timesOutdated, true);
  // The organizer sets the new times; they show again.
  const fixed = await call('orgA', 'PUT', `/events/${EV}/day-guide`, { ...GOOD, doorsOpenAt: iso(START + 7 * 24 * H - H), lastEntryAt: null });
  assert.equal(fixed.status, 200);
  assert.equal(guideOf(fixed).timesOutdated, false);
});

test('cancelled: the page still opens and says so, with no tips or doors time', async () => {
  fake.db.events.find((e) => e.id === EV).status = 'cancelled';
  const r = await call('buyer', 'GET', `/tickets/events/${EV}/day`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.event.cancelled, true);
  assert.equal(r.body.data.guide.empty, true);
  fake.db.events.find((e) => e.id === EV).status = 'published';
  fake.db.events.find((e) => e.id === EV).starts_at = iso(START);
  fake.db.events.find((e) => e.id === EV).ends_at = iso(END);
});

test('unpublished or suspended: holders get no page', async () => {
  const ev = fake.db.events.find((e) => e.id === EV);
  ev.status = 'suspended';
  assert.equal((await call('buyer', 'GET', `/tickets/events/${EV}/day`)).status, 404);
  ev.status = 'published';
});

// ── 5. Tonight, for someone with no ticket and no account ────────────────────

test('tonight: Cairo, Egypt — its events, soonest first, real stock, the right button', async () => {
  const r = await call(null, 'GET', '/public/tonight?city=Cairo&country=EG');
  assert.equal(r.status, 200);
  const all = r.body.data.sections.flatMap((s) => s.events.map((e) => ({ ...e, section: s.key })));
  const ids = all.map((e) => e.id);
  assert.ok(!ids.includes(EV_US), 'not Alexandria, Virginia');
  assert.ok(!ids.includes(EV_PRIVATE), 'a private event is not listed');
  assert.deepEqual(ids.slice(0, 3), [EV, EV_FREE, EV_SOLD], 'soonest first');
  const oud = all.find((e) => e.id === EV);
  assert.equal(oud.section, 'soon');
  assert.equal(oud.tonight.cta, 'tickets');
  assert.equal(oud.fromPriceCents, 25000, 'the hidden free comp type is not the price');
  assert.equal(oud.availability.seatsAvailable, 20, 'from the real stock');
  assert.equal(all.find((e) => e.id === EV_SOLD).tonight.cta, 'soldout');
  assert.equal(all.find((e) => e.id === EV_FREE).tonight.cta, 'free');
});

test('tonight: free only, near me, and a quiet city widened to its country', async () => {
  const free = await call(null, 'GET', '/public/tonight?city=Cairo&country=EG&free=true');
  assert.deepEqual(free.body.data.sections.flatMap((s) => s.events.map((e) => e.id)), [EV_FREE]);

  const near = await call(null, 'GET', '/public/tonight?lat=30.04&lng=31.23');
  const nearIds = near.body.data.sections.flatMap((s) => s.events.map((e) => e.id));
  assert.ok(nearIds.includes(EV) && !nearIds.includes(EV_US));
  assert.ok(near.body.data.sections.flatMap((s) => s.events).every((e) => typeof e.distanceKm === 'number'));

  const quiet = await call(null, 'GET', '/public/tonight?city=Giza&country=EG');
  assert.deepEqual(quiet.body.data.widened, { kind: 'country', country: 'EG' });
  assert.ok(quiet.body.data.sections.flatMap((s) => s.events.map((e) => e.id)).includes(EV));

  assert.equal((await call(null, 'GET', '/public/tonight?lat=30')).status, 400, 'lat without lng');
});
