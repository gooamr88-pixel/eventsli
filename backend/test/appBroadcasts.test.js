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

test('an organizer cannot reach everyone with the app, or a city', async () => {
  assert.deepEqual(svc.AUDIENCES.organizer, ['event_holders', 'my_buyers']);
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'all_app' } }, 'u1'), 'VALIDATION_ERROR');
  await refused(svc.preview(organizer, { audience: { type: 'city', city: 'Houston' } }), 'VALIDATION_ERROR');
  assert.equal(calls.length, 0, 'refused before reading anything');
});

test('an organizer cannot pick another organizer’s event, as audience or as the tap', async () => {
  handlers.events = () => ({ data: { id: EVENT, slug: 'x', title: 'X', organizer_id: OTHER_ORG }, error: null });
  await refused(svc.preview(organizer, { audience: { type: 'event_holders', eventId: EVENT } }), 'NOT_FOUND');
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'my_buyers' }, eventId: EVENT }, 'u1'), 'NOT_FOUND');
});

const lastDay = (n) => Array.from({ length: n }, (_, i) => ({ id: `old${i}`, created_at: `2026-12-02T0${i}:00:00Z` }));

test('an organizer gets three a day; the fourth is refused and nothing is saved', async () => {
  handlers.events = () => ({ data: { id: EVENT, slug: 'x', title: 'X', organizer_id: ORG }, error: null });
  handlers.app_broadcasts = (op) => (did(op, 'insert').length ? { data: { id: 'new' }, error: null } : { data: lastDay(svc.ORGANIZER_DAILY_LIMIT), error: null });
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'), 'RATE_LIMITED');
  assert.ok(!calls.some((op) => op.table === 'app_broadcasts' && did(op, 'insert').length), 'no row inserted');
});

test('failed and cancelled notifications do not use up the day', async () => {
  handlers.app_broadcasts = () => ({ data: [], error: null });
  await svc.list(organizer);
  const counting = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'not').length);
  assert.deepEqual(did(counting, 'not'), [['status', 'in', '(cancelled,failed)']]);
});

test('two sends at once cannot make a fourth: the one placed after the limit is cancelled before it goes out', async () => {
  handlers.events = () => ({ data: { id: EVENT, slug: 'x', title: 'X', organizer_id: ORG }, error: null });
  let reads = 0;
  handlers.app_broadcasts = (op) => {
    if (did(op, 'insert').length) return { data: { id: 'mine', created_at: '2026-12-02T10:00:00Z' }, error: null };
    if (did(op, 'update').length) return { data: null, error: null };
    reads += 1;
    // First read: 2 counted (the race: the other request has not saved yet).
    // After saving: the other one landed first, so this one is fourth.
    return reads === 1
      ? { data: lastDay(2), error: null }
      : { data: [...lastDay(2), { id: 'theirs' }, { id: 'mine' }], error: null };
  };
  await refused(svc.create(organizer, { title: 'Hi', body: 'There', audience: { type: 'event_holders', eventId: EVENT } }, 'u1'), 'RATE_LIMITED');
  const cancelledMine = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'cancelled');
  assert.ok(cancelledMine, 'the extra one is cancelled');
  assert.deepEqual(did(cancelledMine, 'eq'), [['id', 'mine'], ['status', 'scheduled']]);
});

test('a refused inbox write marks the notification Failed, never "Sent · 0 reached"', async () => {
  const BROADCAST = { id: 'b2', status: 'sending', title: 'T', body: 'B', event_id: null, organizer_id: null, audience: { type: 'event_holders', eventId: EVENT } };
  handlers.app_broadcasts = (op) => (did(op, 'update')[0]?.[0]?.status === 'sending' ? { data: BROADCAST, error: null } : { data: null, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }], count: 1, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = () => ({ data: null, error: { message: 'violates check constraint "user_notifications_kind_known"' } });
  assert.equal(await svc.send('b2'), null);
  const updates = calls.filter((op) => op.table === 'app_broadcasts').map((op) => did(op, 'update')[0]?.[0]).filter(Boolean);
  assert.ok(updates.some((u) => u.status === 'failed'), 'marked failed');
  assert.ok(!updates.some((u) => u.status === 'sent'), 'never marked sent');
});

test('only pushes Expo accepted count as phones reached', async () => {
  const BROADCAST = { id: 'b3', status: 'sending', title: 'T', body: 'B', event_id: null, organizer_id: null, audience: { type: 'event_holders', eventId: EVENT } };
  handlers.app_broadcasts = (op) => (did(op, 'update')[0]?.[0]?.status === 'sending' ? { data: BROADCAST, error: null } : { data: null, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }], count: 2, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = (op) => ({ data: did(op, 'upsert')[0][0].map((r, i) => ({ id: `n${i}`, ...r })), error: null });
  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[aaaaaaaaaaaa]', user_id: 'u1' }, { token: 'ExponentPushToken[bbbbbbbbbbbb]', user_id: 'u2' }], error: null });
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ data: [{ status: 'ok' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }) });
  try {
    assert.deepEqual(await svc.send('b3'), { created: 2, pushed: 1 });
  } finally {
    global.fetch = realFetch;
  }
});

test('a send is claimed once, written once per person, and pushed with the event’s slug', async () => {
  const BROADCAST = { id: 'b1', status: 'sending', title: 'Doors at 8', body: 'See you', event_id: EVENT, organizer_id: ORG, audience: { type: 'event_holders', eventId: EVENT } };
  handlers.app_broadcasts = (op) => {
    // The claim: scheduled → sending, only if still scheduled.
    if (did(op, 'update')[0]?.[0]?.status === 'sending') return { data: BROADCAST, error: null };
    return { data: null, error: null };
  };
  handlers.events = () => ({ data: { id: EVENT, slug: 'adel-ogla-houston', title: 'Adel Ogla', organizer_id: ORG }, error: null });
  handlers.orders = () => ({ data: [{ id: 'o1', user_id: 'u1' }, { id: 'o2', user_id: 'u2' }, { id: 'o3', user_id: 'u1' }], count: 3, error: null });
  handlers.profiles = () => ({ data: [], error: null });
  handlers.user_notifications = (op) => {
    const rows = did(op, 'upsert')[0][0];
    return { data: rows.map((r, i) => ({ id: `n${i}`, ...r })), error: null };
  };
  handlers.push_devices = () => ({ data: [{ token: 'ExponentPushToken[aaaaaaaaaaaa]', user_id: 'u1' }], error: null });

  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) }; };
  try {
    const out = await svc.send('b1');
    assert.deepEqual(out, { created: 2, pushed: 1 });
  } finally {
    global.fetch = realFetch;
  }

  const claim = calls.find((op) => op.table === 'app_broadcasts' && did(op, 'update')[0]?.[0]?.status === 'sending');
  assert.deepEqual(did(claim, 'eq'), [['id', 'b1'], ['status', 'scheduled']], 'only a still-scheduled row is claimed');

  const written = calls.find((op) => op.table === 'user_notifications');
  const rows = did(written, 'upsert')[0][0];
  assert.equal(rows.length, 2, 'u1 bought twice and is written once');
  assert.ok(rows.every((r) => r.kind === 'broadcast' && r.dedupe_key === 'broadcast:b1' && r.event_id === EVENT));

  assert.equal(sent.length, 1);
  assert.equal(sent[0][0].data.eventSlug, 'adel-ogla-houston', 'a tap opens the event');
  assert.equal(sent[0][0].title, 'Doors at 8');

  const done = calls.filter((op) => op.table === 'app_broadcasts').map((op) => did(op, 'update')[0]?.[0]).find((u) => u?.status === 'sent');
  assert.equal(done.recipients, 2);
  assert.equal(done.pushed, 1);
});

test('a broadcast already claimed (or cancelled) is not sent again', async () => {
  handlers.app_broadcasts = () => ({ data: null, error: null });
  assert.equal(await svc.send('b1'), null);
  assert.ok(!calls.some((op) => op.table === 'user_notifications'));
});
