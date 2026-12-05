const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Sets DISABLE_RATE_LIMIT before the app builds its limiters. Must come first.
require('../helpers/testEnv');

const { supabase } = require('../../config/supabase');
const app = require('../../app');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * LIVE GUIDE against the REAL database (2026-12-04 final review): the whole
 * app, real sign-in cookies, and migration 20270104090000's table, constraints
 * and cascade. The twin of test/liveGuideFlow.test.js, which runs the same
 * flows with no database; this one is what proves the SQL. CI runs it on
 * `supabase start` with every migration applied.
 *
 *   organizer   writes the guide; the content rule refuses a banned word
 *   holder      opens the Event Day page; a stranger cannot
 *   admin       hides it (public + holders lose it), shows it, removes a tip
 *   the event   postponed → old times not shown; cancelled → no guide
 *   tonight     the event is on the list with its real price and button
 *   the table   its constraints, and it goes with its event
 * ─────────────────────────────────────────────────────────────────────────────
 */

let server; let baseUrl;
const stamp = Date.now();
const PASSWORD = 'a-perfectly-long-passphrase';
const CITY = `Guidetown ${stamp}`;
const H = 3_600_000;
const START = Date.now() + 2 * H;
const iso = (ms) => new Date(ms).toISOString();
const cleanup = { profiles: [], organizers: [], events: [], orders: [] };
let eventId; let slug; let organizerId;

function client() {
  let cookie = null;
  return async function call(method, path, body) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const organizer = client();
const admin = client();
const buyer = client();
const stranger = client();
const anon = client();

async function signUp(as, who, { role } = {}) {
  const email = `lg-${who}-${stamp}@eventsli-test.invalid`;
  const r = await as('POST', '/auth/register', { email, password: PASSWORD, fullName: `Guide ${who}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  cleanup.profiles.push(r.body.data.id);
  await supabase.from('profiles')
    .update({ email_verified_at: new Date().toISOString(), ...(role ? { role } : {}) })
    .eq('id', r.body.data.id);
  const login = await as('POST', '/auth/login', { email, password: PASSWORD });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return r.body.data.id;
}

before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  await signUp(organizer, 'org');
  const org = await organizer('POST', '/organizer', {
    displayName: `Guide Co ${stamp}`, legalName: 'Guide Co Ltd.', country: 'EG', acceptPolicies: true,
    description: 'Runs the events this integration suite creates and deletes.',
  });
  assert.equal(org.status, 201, JSON.stringify(org.body));
  organizerId = org.body.data.id;
  cleanup.organizers.push(organizerId);

  await signUp(admin, 'admin', { role: 'admin' });
  const buyerId = await signUp(buyer, 'buyer');
  await signUp(stranger, 'stranger');

  // A published event tonight in a city of its own, seeded directly: the
  // publishing flow has its own tests, and this one is about the day.
  const { data: terms } = await supabase.from('terms_versions')
    .select('id').eq('audience', 'organizer').eq('is_current', true).single();
  const { data: ev, error } = await supabase.from('events').insert({
    organizer_id: organizerId, slug: `oud-night-${stamp}`, title: `Oud Night ${stamp}`,
    country: 'EG', timezone: 'Africa/Cairo', currency: 'EGP', status: 'published', city: CITY,
    venue_name: 'Garden Theatre', terms_accepted_id: terms.id, admission_type: 'general',
    starts_at: iso(START), ends_at: iso(START + 4 * H),
  }).select('id, slug').single();
  if (error) throw new Error(`seed event: ${error.message}`);
  eventId = ev.id; slug = ev.slug;
  cleanup.events.push(eventId);

  const { error: tierError } = await supabase.from('ticket_tiers').insert({
    event_id: eventId, name: 'General', price_cents: 25000, quantity: 100,
  });
  if (tierError) throw new Error(`seed tier: ${tierError.message}`);

  const { data: order, error: orderError } = await supabase.from('orders').insert({
    event_id: eventId, organizer_id: organizerId, user_id: buyerId, channel: 'manual', status: 'paid',
    currency: 'EGP', quantity: 1, subtotal_cents: 25000, buyer_total_cents: 25000,
    organizer_net_cents: 25000, fee_bearer: 'organizer', guest_name: 'Guide Buyer',
  }).select('id').single();
  if (orderError) throw new Error(`seed order: ${orderError.message}`);
  cleanup.orders.push(order.id);
});

after(async () => {
  for (const id of cleanup.orders) await supabase.from('orders').delete().eq('id', id);
  for (const id of cleanup.events) {
    await supabase.from('admin_audit').delete().eq('target_id', id);
    await supabase.from('events').delete().eq('id', id);
  }
  for (const id of cleanup.organizers) {
    await supabase.from('organizer_payment_methods').delete().eq('organizer_id', id);
    await supabase.from('organizers').delete().eq('id', id);
  }
  for (const id of cleanup.profiles) {
    await supabase.from('terms_acceptances').delete().eq('user_id', id);
    await supabase.from('sessions').delete().eq('user_id', id);
    await supabase.from('profiles').delete().eq('id', id);
  }
  await new Promise((r) => server.close(r));
});

const GUIDE = {
  doorsOpenAt: iso(START - H),
  arriveEarlyMinutes: 20,
  entrance: 'Gate 3, by the fountain',
  facts: { familySeating: true, prayerArea: true, parking: 'paid' },
  tips: [{ text: 'Come early, the gate is busiest at 7:30.' }, { text: 'Bring a light jacket.', textAr: 'أحضر سترة خفيفة.' }],
};
const pageGuide = async () => (await anon('GET', `/public/events/${slug}`)).body?.data?.dayGuide;

test('organizer: a banned word is refused; a good guide is saved and on the event page', async () => {
  const bad = await organizer('PUT', `/events/${eventId}/day-guide`, { ...GUIDE, tips: [{ text: 'Cheap beer at the bar all night' }] });
  assert.equal(bad.status, 422, JSON.stringify(bad.body));
  assert.equal(bad.body.error, 'CONTENT_RULE');

  const ok = await organizer('PUT', `/events/${eventId}/day-guide`, GUIDE);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const g = await pageGuide();
  assert.equal(g.tips.length, 2);
  assert.equal(g.entrance.en, GUIDE.entrance);
});

test('holder: the buyer opens the Event Day page; a stranger and a signed-out caller cannot', async () => {
  const r = await buyer('GET', `/tickets/events/${eventId}/day`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.guide.doorsOpenAt, GUIDE.doorsOpenAt);
  assert.equal((await stranger('GET', `/tickets/events/${eventId}/day`)).status, 404);
  assert.equal((await anon('GET', `/tickets/events/${eventId}/day`)).status, 401);
});

test('admin: hide takes it off the page and the Event Day page at once; show brings it back', async () => {
  const hid = await admin('POST', `/admin/events/${eventId}/day-guide/hide`, { reason: 'Misleading parking' });
  assert.equal(hid.status, 200, JSON.stringify(hid.body));
  assert.equal((await pageGuide()).empty, true);
  assert.equal((await buyer('GET', `/tickets/events/${eventId}/day`)).body.data.guide.empty, true);
  const own = await organizer('GET', `/events/${eventId}/day-guide`);
  assert.equal(own.body.data.guide.hidden.reason, 'Misleading parking');
  const { data: audit } = await supabase.from('admin_audit').select('action').eq('target_id', eventId);
  assert.ok(audit.some((a) => a.action === 'day_guide.hidden'));

  assert.equal((await admin('POST', `/admin/events/${eventId}/day-guide/show`)).status, 200);
  assert.equal((await pageGuide()).empty, false);
});

test('admin: removes one tip', async () => {
  const r = await admin('DELETE', `/admin/events/${eventId}/day-guide/tips/0`, { expected: GUIDE.tips[0].text });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual((await pageGuide()).tips.map((t) => t.text), [GUIDE.tips[1].text]);
});

test('tonight: the event is listed in its city with its real price and button', async () => {
  const r = await anon('GET', `/public/tonight?city=${encodeURIComponent(CITY)}&country=EG`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cards = r.body.data.sections.flatMap((s) => s.events);
  const card = cards.find((c) => c.id === eventId);
  assert.ok(card, 'listed');
  assert.equal(card.fromPriceCents, 25000);
  assert.equal(card.tonight.cta, 'tickets');
});

test('postponed: the old doors time is not shown and the organizer is told', async () => {
  await supabase.from('events').update({ starts_at: iso(START + 7 * 24 * H), ends_at: iso(START + 7 * 24 * H + 4 * H) }).eq('id', eventId);
  const r = await buyer('GET', `/tickets/events/${eventId}/day`);
  assert.equal(r.body.data.guide.doorsOpenAt, null);
  assert.equal(r.body.data.guide.timesOutdated, true);
  assert.equal((await organizer('GET', `/events/${eventId}/day-guide`)).body.data.guide.timesOutdated, true);
  await supabase.from('events').update({ starts_at: iso(START), ends_at: iso(START + 4 * H) }).eq('id', eventId);
});

test('cancelled: the Event Day page says so, with no guide', async () => {
  await supabase.from('events').update({ status: 'cancelled' }).eq('id', eventId);
  const r = await buyer('GET', `/tickets/events/${eventId}/day`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.event.cancelled, true);
  assert.equal(r.body.data.guide.empty, true);
  await supabase.from('events').update({ status: 'published' }).eq('id', eventId);
});

test('the table: its constraints hold, and it goes with its event', async () => {
  const bad = async (patch) => (await supabase.from('event_day_guides').update(patch).eq('event_id', eventId)).error;
  assert.ok(await bad({ arrive_early_minutes: 500 }), 'arrive early over 240');
  assert.ok(await bad({ tips: Array.from({ length: 9 }, () => ({ text: 'x' })) }), 'more than 8 tips');
  assert.ok(await bad({ facts: [] }), 'facts must be an object');
  assert.ok(await bad({ doors_open_at: iso(START), last_entry_at: iso(START - H) }), 'last entry before doors');
  assert.ok(await bad({ hidden_reason: 'x'.repeat(301) }), 'reason over 300');

  // A throwaway event with a guide, deleted: the guide goes too.
  const { data: terms } = await supabase.from('terms_versions')
    .select('id').eq('audience', 'organizer').eq('is_current', true).single();
  const { data: tmp } = await supabase.from('events').insert({
    organizer_id: organizerId, slug: `tmp-${stamp}`, title: 'Tmp', country: 'EG', timezone: 'Africa/Cairo',
    currency: 'EGP', status: 'draft', terms_accepted_id: terms.id, starts_at: iso(START), ends_at: iso(START + H),
  }).select('id').single();
  await supabase.from('event_day_guides').insert({ event_id: tmp.id, tips: [] });
  await supabase.from('events').delete().eq('id', tmp.id);
  const { data: left } = await supabase.from('event_day_guides').select('event_id').eq('event_id', tmp.id);
  assert.equal(left.length, 0);
});
