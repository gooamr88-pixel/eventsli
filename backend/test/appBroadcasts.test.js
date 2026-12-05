const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * App notifications written by hand (2026-12-02, services/appBroadcasts.js):
 * the limits on words and times, what an organizer may NOT reach, the daily
 * limit, and a send — claimed once, written once per person, pushed with the
 * event's slug so a tap opens it.
 *
 * The database is a recording stand-in (as in attendeeApp.test.js): each
 * query is answered by a per-table handler and remembered.
 */
const root = path.join(__dirname, '..');
function stub(rel, exports) {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const calls = [];
let handlers = {};
function from(table) {
  const op = { table, ops: [] };
  calls.push(op);
  const q = new Proxy({}, {
    get(_, key) {
      if (key === 'then') {
        return (resolve, reject) => Promise.resolve()
          .then(() => (handlers[table] || (() => ({ data: null, error: null })))(op))
          .then(resolve, reject);
      }
      return (...args) => { op.ops.push([key, args]); return q; };
    },
  });
  return q;
}
const did = (op, name) => op.ops.filter(([k]) => k === name).map(([, a]) => a);
stub('config/supabase.js', { supabase: { from } });

const svc = require('../services/appBroadcasts');

const ORG = '00000000-0000-4000-8000-0000000000aa';
const OTHER_ORG = '00000000-0000-4000-8000-0000000000bb';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const organizer = { sender: 'organizer', organizerId: ORG };
const admin = { sender: 'admin', organizerId: null };

beforeEach(() => { calls.length = 0; handlers = {}; });

async function refused(promise, code) {
  await assert.rejects(promise, (err) => { assert.equal(err.code, code); return true; });
}

test('words: a title and a message are required and short enough for a lock screen', () => {
  assert.throws(() => svc.checkWords({ title: '  ', body: 'x' }), /title/);
  assert.throws(() => svc.checkWords({ title: 'x'.repeat(svc.TITLE_MAX + 1), body: 'x' }), /title/);
  assert.throws(() => svc.checkWords({ title: 'Hi', body: 'x'.repeat(svc.BODY_MAX + 1) }), /message/);
  assert.deepEqual(svc.checkWords({ title: ' Doors at 8 ', body: ' See you ' }), { title: 'Doors at 8', body: 'See you' });
});

test('when: now, within a minute is now, a past time is refused, more than 30 days ahead is refused', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  assert.equal(svc.checkWhen(null, now), null);
  assert.equal(svc.checkWhen('2026-12-02T12:00:30Z', now), null);
  assert.equal(svc.checkWhen('2026-12-02T11:59:30Z', now), null, 'a few seconds late: now');
  // Review 2026-12-02: a time already gone used to mean "send to everyone now".
  assert.throws(() => svc.checkWhen('2026-12-01T12:00:00Z', now), /has passed/);
  assert.throws(() => svc.checkWhen('2026-12-02T11:58:00Z', now), /has passed/);
  assert.equal(svc.checkWhen('2026-12-03T09:00:00Z', now), '2026-12-03T09:00:00.000Z');
  assert.throws(() => svc.checkWhen('2027-02-01T00:00:00Z', now), /30 days/);
  assert.throws(() => svc.checkWhen('not a date', now), /not valid/);
});

test('an organizer cannot reach everyone with the app, a city or a category — only their own people', async () => {
  assert.deepEqual(svc.AUDIENCES.organizer, ['event_holders', 'upcoming_holders', 'past_attendees', 'org_savers', 'my_buyers']);
  await refused(svc.create(organizer, { kind: 'offer', title: 'Hi', body: 'There', audience: { type: 'all_app' } }, 'u1'), 'VALIDATION_ERROR');
  await refused(svc.preview(organizer, { kind: 'offer', audience: { type: 'city', city: 'Houston' } }), 'VALIDATION_ERROR');
  await refused(svc.preview(organizer, { kind: 'offer', audience: { type: 'category', category: 'concert' } }), 'VALIDATION_ERROR');
  assert.equal(calls.length, 0, 'refused before reading anything');
});

test('an event update goes to one event’s people; anything wider must be news & offers', async () => {
  await refused(svc.preview(admin, { kind: 'update', audience: { type: 'all_app' } }), 'VALIDATION_ERROR');
  await refused(svc.preview(organizer, { kind: 'update', audience: { type: 'my_buyers' } }), 'VALIDATION_ERROR');
  await refused(svc.preview(admin, { kind: 'promo', audience: { type: 'all_app' } }), 'VALIDATION_ERROR');
  assert.equal(calls.length, 0);
});

test('an organizer cannot pick another organizer’s event, as audience or as the tap', async () => {
  handlers.events = () => ({ data: { id: EVENT, slug: 'x', title: 'X', organizer_id: OTHER_ORG }, error: null });
  await refused(svc.preview(organizer, { audience: { type: 'event_holders', eventId: EVENT } }), 'NOT_FOUND');
  await refused(svc.create(organizer, { kind: 'offer', title: 'Hi', body: 'There', audience: { type: 'my_buyers' }, action: { type: 'event', eventId: EVENT } }, 'u1'), 'NOT_FOUND');
});

test('tap actions: https links for admins only; an organizer’s page is their own', async () => {
  assert.deepEqual(svc.ACTIONS.organizer, ['inbox', 'event', 'tickets', 'organizer']);
  await refused(svc.checkAction(organizer, { type: 'url', url: 'https://example.com' }, null), 'VALIDATION_ERROR');
  await refused(svc.checkAction(admin, { type: 'url', url: 'http://example.com' }, null), 'VALIDATION_ERROR');
  await refused(svc.checkAction(admin, { type: 'url', url: 'javascript:alert(1)' }, null), 'VALIDATION_ERROR');
  assert.deepEqual((await svc.checkAction(admin, { type: 'url', url: 'https://eventsli.com/vip' }, null)).action, { type: 'url', url: 'https://eventsli.com/vip' });
  assert.deepEqual((await svc.checkAction(admin, { type: 'tickets' }, null)).action, { type: 'tickets' });

  handlers.organizers = (op) => ({ data: { id: did(op, 'eq')[0][1], slug: 'sawa-entertainment', display_name: 'Sawa' }, error: null });
  const own = await svc.checkAction(organizer, { type: 'organizer' }, null);
  assert.deepEqual(own.action, { type: 'organizer', organizerId: ORG, organizerSlug: 'sawa-entertainment' });

  // No action chosen: the audience's event when there is one, else the inbox.
  const ev = { id: EVENT, slug: 'adel-ogla-houston', organizer_id: ORG };
  assert.deepEqual((await svc.checkAction(organizer, null, ev)).action, { type: 'event', eventId: EVENT, eventSlug: 'adel-ogla-houston' });
  assert.deepEqual((await svc.checkAction(organizer, null, null)).action, { type: 'inbox' });
});

test('the push carries what a tap does', () => {
  assert.deepEqual(svc.pushExtra({ type: 'event', eventId: EVENT, eventSlug: 's' }), { action: 'event', eventSlug: 's' });
  assert.deepEqual(svc.pushExtra({ type: 'url', url: 'https://x.y' }), { action: 'url', url: 'https://x.y' });
  assert.deepEqual(svc.pushExtra(null), { action: 'inbox' });
});

const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
/** n notifications that went out in the last few hours, written in order. */
const lastDay = (n) => Array.from({ length: n }, (_, i) => ({
  id: `old${i}`, created_at: iso(Date.now() - (10 - i) * HOUR), scheduled_at: iso(Date.now() - (n - i) * HOUR), status: 'sent', recipients: 5,
}));
const ORG_EVENT = { id: EVENT, slug: 'x', title: 'X', organizer_id: ORG, starts_at: '2099-01-01T20:00:00Z' };

test('the limit: no 24 hours may hold more than three, counted by when they go out', () => {
  const t0 = Date.parse('2026-12-03T12:00:00Z');
  assert.equal(svc.overLimit([t0 - 2 * HOUR, t0 - HOUR], t0), false, 'a third is fine');
  assert.equal(svc.overLimit([t0 - 3 * HOUR, t0 - 2 * HOUR, t0 - HOUR], t0), true, 'a fourth within the day is not');
  assert.equal(svc.overLimit([t0 - 25 * HOUR, t0 - 24.5 * HOUR, t0 - 24.1 * HOUR], t0), false, 'yesterday is over');
  // Review 2026-12-03: three scheduled for next week used to block tonight.
  assert.equal(svc.overLimit([t0 + 7 * 24 * HOUR, t0 + 7 * 24 * HOUR + HOUR, t0 + 7 * 24 * HOUR + 2 * HOUR], t0), false);
  // A later one counts when it falls in the same 24 hours.
  assert.equal(svc.overLimit([t0 - 20 * HOUR, t0 + 2 * HOUR, t0 + 3 * HOUR], t0), true, 'the day starting at t0 would hold four');
  assert.equal(svc.overLimit([t0 - 20 * HOUR, t0 + 20 * HOUR, t0 + 21 * HOUR], t0), false, 'no single day holds four');
});

test('an organizer gets three a day; the fourth is refused and nothing is saved', async () => {
  handlers.events = () => ({ data: ORG_EVENT, error: null });
  handlers.app_broadcasts = (op) => (did(op, 'insert').length ? { data: { id: 'new' }, error: null } : { data: lastDay(svc.ORGANIZER_DAILY_LIMIT), error: null });
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'), 'RATE_LIMITED');
  assert.ok(!calls.some((op) => op.table === 'app_broadcasts' && did(op, 'insert').length), 'no row inserted');
});

test('cancelled ones, and failed ones that reached nobody, do not use up the day; a partly sent one does', async () => {
  const now = Date.now();
  handlers.app_broadcasts = (op) => (did(op, 'neq').length
    ? { data: [
      { id: 'a', scheduled_at: iso(now - HOUR), status: 'failed', recipients: 0 },
      { id: 'b', scheduled_at: iso(now - 2 * HOUR), status: 'failed', recipients: 40 },
      { id: 'c', scheduled_at: iso(now - 3 * HOUR), status: 'sent', recipients: 9 },
      { id: 'd', scheduled_at: iso(now + 2 * HOUR), status: 'scheduled', recipients: null },
    ], error: null }
    : { data: [], error: null });
  const { limit } = await svc.list(organizer);
  const counting = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'neq').length);
  assert.deepEqual(did(counting, 'neq'), [['status', 'cancelled']]);
  assert.deepEqual(limit, { perDay: 3, used: 2, upcoming: 1, canSendNow: false }, 'b, c and d share a day with now');
});

test('a new one is saved HELD, re-checked, and only then released to be sent', async () => {
  handlers.events = () => ({ data: ORG_EVENT, error: null });
  handlers.app_broadcasts = (op) => {
    if (did(op, 'insert').length) return { data: { id: 'mine', created_at: iso(Date.now()), status: 'held' }, error: null };
    const upd = did(op, 'update')[0]?.[0];
    if (upd?.status === 'scheduled') return { data: { id: 'mine', status: 'scheduled', scheduled_at: '2099-01-01T00:00:00Z' }, error: null };
    if (upd) return { data: null, error: null };
    return { data: [], error: null };
  };
  const later = new Date(Date.now() + 2 * 24 * HOUR).toISOString();
  const made = await svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT }, scheduledAt: later }, 'u1');
  const insert = did(calls.find((op) => op.table === 'app_broadcasts' && did(op, 'insert').length), 'insert')[0][0];
  assert.equal(insert.status, 'held', 'nothing sends a held one');
  const release = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'scheduled');
  assert.deepEqual(did(release, 'eq'), [['id', 'mine'], ['status', 'held']]);
  assert.equal(made.status, 'scheduled');
});

test('two sends at once cannot make a fourth: the one saved after the limit is cancelled while still held', async () => {
  handlers.events = () => ({ data: ORG_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u9' }], count: 1, error: null });
  const mineAt = iso(Date.now());
  let reads = 0;
  handlers.app_broadcasts = (op) => {
    if (did(op, 'insert').length) return { data: { id: 'mine', created_at: mineAt, scheduled_at: mineAt }, error: null };
    if (did(op, 'update').length) return { data: null, error: null };
    reads += 1;
    // First read: 2 counted (the race: the other request has not saved yet).
    // After saving: the other one landed first, so this one is fourth.
    const theirs = { id: 'theirs', created_at: iso(Date.now() - 1000), scheduled_at: iso(Date.now() - 1000), status: 'scheduled' };
    return reads === 1
      ? { data: lastDay(2), error: null }
      : { data: [...lastDay(2), theirs, { id: 'mine', created_at: mineAt, scheduled_at: mineAt, status: 'held' }], error: null };
  };
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'), 'RATE_LIMITED');
  const cancelledMine = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'cancelled');
  assert.ok(cancelledMine, 'the extra one is cancelled');
  assert.deepEqual(did(cancelledMine, 'eq'), [['id', 'mine'], ['status', 'held']]);
  assert.ok(!calls.some((op) => did(op, 'update')[0]?.[0]?.status === 'scheduled'), 'never released');
});

test('sent now to nobody is refused with the reason, and nothing is saved (owner, 2026-12-05)', async () => {
  handlers.events = () => ({ data: ORG_EVENT, error: null });
  handlers.app_broadcasts = (op) => (did(op, 'insert').length ? { data: { id: 'new' }, error: null } : { data: [], error: null });
  handlers.orders = () => ({ data: [], count: 0, error: null });
  // An event update to an event nobody holds tickets for.
  await assert.rejects(
    svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'),
    (err) => { assert.equal(err.code, 'CONFLICT'); assert.match(err.message, /holds a paid ticket/); return true; },
  );
  // News & offers to people who have not turned them on.
  handlers.push_devices = () => ({ data: [{ user_id: 'u1' }, { user_id: 'u2' }], count: 2, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = () => ({ data: [], error: null });
  await assert.rejects(
    svc.create(admin, { kind: 'offer', title: 'Hi', body: 'There', audience: { type: 'all_app' } }, 'u1'),
    (err) => { assert.equal(err.code, 'CONFLICT'); assert.match(err.message, /None of the 2 people/); assert.match(err.message, /News & offers/); return true; },
  );
  assert.ok(!calls.some((op) => op.table === 'app_broadcasts' && did(op, 'insert').length), 'no row inserted');

  // Scheduled for later: allowed — the audience may grow by then.
  handlers.app_broadcasts = (op) => (did(op, 'insert').length ? { data: { id: 'later', status: 'scheduled' }, error: null } : { data: [], error: null });
  const later = new Date(Date.now() + 2 * 24 * HOUR).toISOString();
  const made = await svc.create(admin, { kind: 'offer', title: 'Hi', body: 'There', audience: { type: 'all_app' }, scheduledAt: later }, 'u1');
  assert.equal(made.status, 'scheduled');
});

test('a held one left by a crash is cancelled by the scheduler', async () => {
  handlers.app_broadcasts = () => ({ data: [], error: null });
  await svc.sendDue();
  const sweep = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'cancelled');
  assert.ok(sweep);
  assert.deepEqual(did(sweep, 'eq'), [['status', 'held']]);
});

// ─── Sending ───────────────────────────────────────────────────────────────

const FUTURE = '2099-01-01T20:00:00Z';
const LIVE_EVENT = { id: EVENT, slug: 'adel-ogla-houston', title: 'Adel Ogla', organizer_id: ORG, status: 'published', starts_at: FUTURE, ends_at: null };

/**
 * The broadcast's table for a send: the read before the claim says it is
 * `status`; the conditional claim hands back `row`; everything else is null.
 */
function broadcastTable(row, { status = 'scheduled', attempts = 0, claimedAt = null } = {}) {
  return (op) => {
    const upd = did(op, 'update')[0]?.[0];
    if (!upd && did(op, 'select').length) return { data: { id: row.id, status, attempts, claimed_at: claimedAt }, error: null };
    if (upd?.status === 'sending') return { data: { ...row, status: 'sending' }, error: null };
    return { data: null, error: null };
  };
}
const inboxTable = (reached) => (op) => (did(op, 'upsert').length
  ? { data: did(op, 'upsert')[0][0].map((r, i) => ({ id: `n${i}`, ...r })), error: null }
  : { data: null, count: reached, error: null });
const updatesTo = (table) => calls.filter((op) => op.table === table).map((op) => did(op, 'update')[0]?.[0]).filter(Boolean);
async function withExpo(answer, fn) {
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    const batch = JSON.parse(init.body);
    sent.push(...batch);
    return { ok: true, json: async () => ({ data: answer(batch) }) };
  };
  try { return { out: await fn(), sent }; } finally { global.fetch = realFetch; }
}

test('a refused inbox write marks the notification Failed, never "Sent · 0 reached"', async () => {
  const B = { id: 'b2', kind: 'update', title: 'T', body: 'B', event_id: null, organizer_id: null, audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'inbox' } };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.events = () => ({ data: LIVE_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }], count: 1, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = (op) => (did(op, 'upsert').length
    ? { data: null, error: { message: 'violates check constraint "user_notifications_kind_known"' } }
    : { data: null, count: 0, error: null });
  assert.equal(await svc.send('b2'), null);
  const updates = updatesTo('app_broadcasts');
  assert.ok(updates.some((u) => u.status === 'failed'), 'marked failed');
  assert.ok(!updates.some((u) => u.status === 'sent'), 'never marked sent');
});

test('a send cut off PART WAY stays "sending" to be resumed, never Failed (sending it again would reach people twice)', async () => {
  const B = { id: 'b9', kind: 'update', title: 'T', body: 'B', event_id: null, organizer_id: ORG, audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'inbox' } };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.events = () => ({ data: LIVE_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }], count: 2, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  // The write fails, but an earlier batch had already reached one person.
  handlers.user_notifications = (op) => (did(op, 'upsert').length
    ? { data: null, error: { message: 'statement timeout' } }
    : { data: null, count: 1, error: null });
  assert.equal(await svc.send('b9'), null);
  const updates = updatesTo('app_broadcasts');
  assert.ok(!updates.some((u) => u.status === 'failed' || u.status === 'sent'), 'left sending, for the resume');
  assert.ok(updates.some((u) => u.recipients === 1 && !('status' in u)), 'what it reached so far is kept');
});

test('a test that could not go out says why — not always "check your phone"', () => {
  assert.match(svc.testFailure({ disabled: true }), /our side/);
  assert.match(svc.testFailure({ errors: ['InvalidCredentials'] }), /not finished/);
  assert.match(svc.testFailure({ errors: ['DeviceNotRegistered'] }), /Open the Eventsli app/);
  assert.match(svc.testFailure({ unreachable: true }), /could not reach/);
  assert.match(svc.testFailure({ errors: ['Weird'] }), /\(Weird\)/);
  assert.match(svc.testFailure({}), /notifications are allowed/);
});

test('only pushes Expo accepted count as phones reached', async () => {
  const B = { id: 'b3', kind: 'update', title: 'T', body: 'B', event_id: null, organizer_id: null, audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'inbox' } };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.events = () => ({ data: LIVE_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }], count: 2, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = inboxTable(2);
  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[aaaaaaaaaaaa]', user_id: 'u1' }, { token: 'ExponentPushToken[bbbbbbbbbbbb]', user_id: 'u2' }], error: null });
  const { out } = await withExpo(() => [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }], () => svc.send('b3'));
  assert.deepEqual(out, { created: 2, pushed: 1 });
});

test('a send is claimed once, written once per person, and pushed with the event’s slug', async () => {
  const B = {
    id: 'b1', kind: 'update', title: 'Doors at 8', body: 'See you', event_id: EVENT, organizer_id: ORG,
    audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'event', eventId: EVENT, eventSlug: 'old-slug' },
  };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.events = () => ({ data: LIVE_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }, { id: 'o3', user_id: 'u1' }], count: 3, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = inboxTable(2);
  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[aaaaaaaaaaaa]', user_id: 'u1' }], error: null });
  const { out, sent } = await withExpo((batch) => batch.map(() => ({ status: 'ok' })), () => svc.send('b1'));
  assert.deepEqual(out, { created: 2, pushed: 1 });

  const claim = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'sending');
  assert.deepEqual(did(claim, 'eq'), [['id', 'b1'], ['status', 'scheduled'], ['attempts', 0]], 'only the row as it was read is claimed');
  assert.equal(did(claim, 'update')[0][0].attempts, 1);

  const rows = did(calls.find((op) => op.table === 'user_notifications' && did(op, 'upsert').length), 'upsert')[0][0];
  assert.equal(rows.length, 2, 'u1 bought twice and is written once');
  assert.ok(rows.every((r) => r.kind === 'broadcast' && r.dedupe_key === 'broadcast:b1' && r.event_id === EVENT && r.broadcast_id === 'b1'));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].data.eventSlug, 'adel-ogla-houston', 'the slug is read at send time, not when written');
  assert.equal(sent[0].data.action, 'event');
  const done = updatesTo('app_broadcasts').find((u) => u.status === 'sent');
  assert.deepEqual([done.recipients, done.pushed], [2, 1]);
});

test('a broadcast already claimed (or cancelled) is not sent again', async () => {
  handlers.app_broadcasts = broadcastTable({ id: 'b1' }, { status: 'sending', claimedAt: new Date().toISOString() });
  assert.equal(await svc.send('b1'), null);
  handlers.app_broadcasts = broadcastTable({ id: 'b1' }, { status: 'cancelled' });
  assert.equal(await svc.send('b1'), null);
  assert.ok(!calls.some((op) => op.table === 'user_notifications'));
  assert.ok(!updatesTo('app_broadcasts').length, 'nothing claimed');
});

test('a tap on an event that is no longer published opens the app’s notifications instead', async () => {
  const B = { id: 'b5', kind: 'offer', title: 'T', body: 'B', event_id: EVENT, organizer_id: null, audience: { type: 'all_app' }, action: { type: 'event', eventId: EVENT, eventSlug: 'gone' } };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.events = () => ({ data: { ...LIVE_EVENT, status: 'cancelled' }, error: null });
  handlers.push_devices = (op) => ({ data: [{ token: 'ExponentPushToken[aaaaaaaaaaa1]', user_id: 'u1' }], count: did(op, 'in').length ? undefined : 1, error: null });
  handlers.profiles = () => ({ data: [{ id: 'u1' }], error: null });
  handlers.user_notifications = (op) => (did(op, 'upsert').length
    ? { data: did(op, 'upsert')[0][0].map((r, i) => ({ id: `n${i}`, ...r })), error: null }
    : { data: [], count: 1, error: null });
  const { sent } = await withExpo((batch) => batch.map(() => ({ status: 'ok' })), () => svc.send('b5'));
  assert.equal(sent[0].data.action, 'inbox');
  assert.equal(sent[0].data.eventSlug, undefined);
});

test('an event update is refused once its event is over — it would be a promotion to past buyers', async () => {
  const over = { ...LIVE_EVENT, starts_at: '2020-01-01T20:00:00Z', ends_at: '2020-01-01T23:00:00Z' };
  handlers.events = () => ({ data: over, error: null });
  await refused(svc.preview(organizer, { kind: 'update', audience: { type: 'event_holders', eventId: EVENT } }), 'VALIDATION_ERROR');
  await refused(svc.create(admin, { kind: 'update', title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'), 'VALIDATION_ERROR');
  // As news & offers it is allowed — and then only reaches people who said yes.
  handlers.orders = () => ({ data: [], count: 0, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = () => ({ data: [], error: null });
  handlers.push_devices = () => ({ data: [], error: null });
  assert.deepEqual(await svc.preview(organizer, { kind: 'offer', audience: { type: 'event_holders', eventId: EVENT } }), { people: 0, eligible: 0, withApp: 0 });

  // Scheduled while it was on, sent after it ended: marked failed, nobody written.
  calls.length = 0;
  const B = { id: 'b6', kind: 'update', title: 'T', body: 'B', event_id: null, organizer_id: ORG, audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'inbox' } };
  handlers.app_broadcasts = broadcastTable(B);
  assert.equal(await svc.send('b6'), null);
  assert.ok(updatesTo('app_broadcasts').some((u) => u.status === 'failed' && /over/.test(u.error)));
  assert.ok(!calls.some((op) => op.table === 'user_notifications' && did(op, 'upsert').length));
});

test('a send cut off by a restart is resumed after 30 minutes, and given up after three tries', async () => {
  const B = { id: 'b7', kind: 'update', title: 'T', body: 'B', event_id: null, organizer_id: null, audience: { type: 'event_holders', eventId: EVENT }, action: { type: 'inbox' }, pushed: 40 };
  const longAgo = new Date(Date.now() - 45 * 60_000).toISOString();
  handlers.app_broadcasts = (op) => {
    const upd = did(op, 'update')[0]?.[0];
    if (!upd && did(op, 'lt').length) return { data: [{ id: 'b7' }], error: null }; // the stuck list
    if (!upd && did(op, 'lte').length) return { data: [], error: null };         // nothing due
    return broadcastTable(B, { status: 'sending', attempts: 1, claimedAt: longAgo })(op);
  };
  handlers.events = () => ({ data: LIVE_EVENT, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }], count: 2, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  // u1 was reached before the restart: the upsert writes only u2, the inbox holds 2.
  handlers.user_notifications = (op) => (did(op, 'upsert').length
    ? { data: [{ id: 'n2', user_id: 'u2', kind: 'broadcast', title: 'T', body: 'B' }], error: null }
    : { data: null, count: 2, error: null });
  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[bbbbbbbbbbbb]', user_id: 'u2' }], error: null });
  const { out, sent } = await withExpo((batch) => batch.map(() => ({ status: 'ok' })), () => svc.sendDue());
  assert.equal(out, 1, 'resumed and finished');
  assert.equal(sent.length, 1, 'only the person not reached yet is pushed');
  const claim = updatesTo('app_broadcasts').find((u) => u.status === 'sending');
  assert.equal(claim.attempts, 2);
  const done = updatesTo('app_broadcasts').find((u) => u.status === 'sent');
  assert.deepEqual([done.recipients, done.pushed], [2, 41], 'counts cover the whole send');

  // A third interruption: no more tries.
  calls.length = 0;
  handlers.app_broadcasts = broadcastTable(B, { status: 'sending', attempts: 3, claimedAt: longAgo });
  assert.equal(await svc.send('b7', { resume: true }), null);
  assert.ok(updatesTo('app_broadcasts').some((u) => u.status === 'failed'));
});

test('news & offers reach only people who said yes, and the database allows one a day each', async () => {
  const B = { id: 'b4', kind: 'offer', title: 'Last tickets', body: 'Hurry', event_id: null, organizer_id: null, audience: { type: 'all_app' }, action: { type: 'inbox' }, scheduled_at: '2026-12-02T18:00:00Z' };
  handlers.app_broadcasts = broadcastTable(B);
  handlers.push_devices = (op) => {
    const all = [{ token: 'ExponentPushToken[aaaaaaaaaaa1]', user_id: 'u1' }, { token: 'ExponentPushToken[aaaaaaaaaaa2]', user_id: 'u2' }, { token: 'ExponentPushToken[aaaaaaaaaaa3]', user_id: 'u3' }];
    const only = did(op, 'in')[0]?.[1];
    return { data: only ? all.filter((d) => only.includes(d.user_id)) : all, count: only ? undefined : all.length, error: null };
  };
  handlers.profiles = () => ({ data: [{ id: 'u1' }, { id: 'u2' }], error: null }); // u3 never said yes
  handlers.user_notifications = (op) => {
    if (did(op, 'upsert').length) return { data: did(op, 'upsert')[0][0].map((r, i) => ({ id: `n${i}`, ...r })), error: null };
    if (did(op, 'eq').some(([c]) => c === 'kind')) return { data: [{ user_id: 'u2' }], error: null }; // u2 had one today
    return { data: null, count: 1, error: null };
  };
  const { out } = await withExpo((batch) => batch.map(() => ({ status: 'ok' })), () => svc.send('b4'));
  assert.deepEqual(out, { created: 1, pushed: 1 });
  const yes = calls.find((op) => op.table === 'profiles');
  assert.deepEqual(did(yes, 'eq'), [['offers_push_opt_in', true]], 'only people who said yes');
  const rows = did(calls.find((op) => op.table === 'user_notifications' && did(op, 'upsert').length), 'upsert')[0][0];
  assert.deepEqual(rows.map((r) => [r.user_id, r.kind, r.dedupe_key]), [['u1', 'offer', 'offer-day:2026-12-02']],
    'keyed by day: a second offer the same day is refused by the database, even sent at the same moment');
  const done = updatesTo('app_broadcasts').find((u) => u.status === 'sent');
  assert.deepEqual([done.audience_size, done.recipients, done.skipped], [3, 1, 2]);
});

test('"send me a test" reaches only the sender’s own phones and inbox, and says so when there are none (owner, 2026-12-05)', async () => {
  handlers.push_devices = () => ({ data: [], error: null });
  await refused(svc.test(admin, { title: 'Hi', body: 'There' }, 'me'), 'CONFLICT');
  assert.ok(!calls.some((op) => op.table === 'user_notifications'), 'no phone: nothing written');

  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[mmmmmmmmmmmm]', user_id: 'me' }], error: null });
  handlers.user_notifications = (op) => (did(op, 'insert').length ? { data: { id: 't1' }, error: null } : { data: null, error: null });
  const { out, sent } = await withExpo(() => [{ status: 'ok' }], () => svc.test(admin, { title: 'Hi', body: 'There', action: { type: 'tickets' } }, 'me'));
  assert.deepEqual(out, { phones: 1 });
  // In the app's Notifications too — it used to be push-only and looked lost.
  const write = calls.find((op) => op.table === 'user_notifications' && did(op, 'insert').length);
  const row = did(write, 'insert')[0][0];
  assert.equal(row.user_id, 'me');
  assert.equal(row.title, 'Test · Hi');
  assert.match(row.dedupe_key, /^test:/);
  assert.equal(row.broadcast_id, undefined, 'counted in no notification’s results');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, 'Test · Hi');
  assert.equal(sent[0].data.action, 'tickets');
  assert.equal(sent[0].data.notificationId, 't1', 'a tap marks the inbox copy read');

  // Refused by Apple/Google: the inbox copy is removed again.
  calls.length = 0;
  await withExpo(() => [{ status: 'error', details: { error: 'DeviceNotRegistered' } }], () => refused(svc.test(admin, { title: 'Hi', body: 'There' }, 'me'), 'CONFLICT'));
  const removed = calls.find((op) => op.table === 'user_notifications' && did(op, 'delete').length);
  assert.ok(removed, 'inbox copy deleted');
  assert.deepEqual(did(removed, 'eq'), [['id', 't1'], ['user_id', 'me']]);
});

test('opened: the person’s own notification, first tap only; offers: yes and no are saved with when', async () => {
  const me = require('../controllers/meController');
  const res = () => { const r = { status(s) { r.code = s; return r; }, json(b) { r.body = b; return r; } }; return r; };

  const r1 = res();
  await me.markOpened({ user: { id: 'u1' }, params: { id: 'n1' } }, r1, (e) => { throw e; });
  const opened = calls.find((op) => op.table === 'user_notifications' && did(op, 'update')[0]?.[0]?.opened_at);
  assert.deepEqual(did(opened, 'eq'), [['user_id', 'u1'], ['id', 'n1']]);
  assert.deepEqual(did(opened, 'is'), [['opened_at', null]]);

  calls.length = 0;
  const r2 = res();
  await me.saveNotificationSettings({ user: { id: 'u1' }, body: { offers: true } }, r2, (e) => { throw e; });
  const yes = did(calls.find((op) => op.table === 'profiles'), 'update')[0][0];
  assert.equal(yes.offers_push_opt_in, true);
  assert.ok(yes.offers_push_opt_in_at, 'when they said yes is kept');

  calls.length = 0;
  await me.saveNotificationSettings({ user: { id: 'u1' }, body: { offers: false } }, res(), (e) => { throw e; });
  const no = did(calls.find((op) => op.table === 'profiles'), 'update')[0][0];
  assert.deepEqual(no, { offers_push_opt_in: false, offers_push_opt_in_at: null });
});
