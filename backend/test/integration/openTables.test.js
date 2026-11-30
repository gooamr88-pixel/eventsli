const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

require('../helpers/testEnv');

const { supabase } = require('../../config/supabase');
const app = require('../../app');
const manual = require('../../services/manualPaymentService');
const tickets = require('../../services/ticketService');
const { heldSelection } = require('../../services/holdRelease');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * OPEN TABLES (owner, 2026-11-29, migration 20261227090000): one table set to
 * open seating on an ordinary numbered-seat event. Against the real database:
 *
 *   · the map sends the open table with its minimum, places left and the
 *     prices of its next places — and its seats WITHOUT numbers;
 *   · a numbered seat there, or the table whole, is refused;
 *   · fewer than the minimum is refused, unless fewer are left;
 *   · places there and numbered seats at another table go in ONE hold;
 *   · a hold given back to the cart comes back as places, not seats;
 *   · the ticket names the table and no seat; a void gives the place back;
 *   · the map editor saves the setting, and a seating row is never open.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const stamp = Date.now();
const ids = { profiles: [], organizers: [], events: [], maps: [] };
let server; let base;
let ev; let premium; let regular; let profileId;
const table = {};
const seatsAt = {};

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function makeEvent(orgId, key) {
  const { data: terms } = await supabase.from('terms_versions')
    .select('id').eq('audience', 'organizer').eq('is_current', true).single();
  const { data, error } = await supabase.from('events').insert({
    organizer_id: orgId, slug: `open-${key}-${stamp}`, title: `Sahara ${key}`,
    country: 'CA', timezone: 'America/Toronto', city: 'Toronto',
    starts_at: new Date(Date.now() + 20 * 86400e3).toISOString(),
    ends_at: new Date(Date.now() + 20 * 86400e3 + 3600e3).toISOString(),
    currency: 'CAD', status: 'published', terms_accepted_id: terms.id,
    admission_type: 'reserved', purchase_mode: 'seat_only', max_tickets_per_order: 10,
    accepts_stripe: true, commission_pct: 10, commission_tax_pct: 0, event_tax_pct: 0,
  }).select('id, slug').single();
  if (error) throw new Error(`seed ${key}: ${error.message}`);
  ids.events.push(data.id);
  return data;
}

async function addTable(eventId, label, count, { tierId, open = false, min = 1 } = {}) {
  let { data: map } = await supabase.from('venue_maps').select('id').eq('event_id', eventId).maybeSingle();
  if (!map) {
    ({ data: map } = await supabase.from('venue_maps').insert({ event_id: eventId, layout_json: {} }).select('id').single());
    ids.maps.push(map.id);
  }
  const { data: t, error } = await supabase.from('tables').insert({
    venue_map_id: map.id, label, seat_count: count, tier_id: tierId, price_cents: 240000,
    places_open: open, places_min: min,
  }).select('id').single();
  if (error) throw new Error(`table ${label}: ${error.message}`);
  const { data: seats } = await supabase.from('seats').insert(
    Array.from({ length: count }, (_, i) => ({
      venue_map_id: map.id, table_id: t.id, tier_id: tierId, section_key: label, row_label: 'A',
      seat_number: String(i + 1), seat_index: i + 1,
    })),
  ).select('id, seat_number');
  seatsAt[label] = seats.sort((a, b) => Number(a.seat_number) - Number(b.seat_number)).map((s) => s.id);
  return t.id;
}

const statusOf = async (seatId) => (await supabase.from('seats').select('status').eq('id', seatId).single()).data.status;

before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const { data: profile } = await supabase.from('profiles').insert({
    email: `open-org-${stamp}@eventsli-test.invalid`, full_name: 'Open Org', role: 'organizer',
  }).select('id').single();
  profileId = profile.id;
  ids.profiles.push(profile.id);
  const { data: org } = await supabase.from('organizers').insert({
    owner_user_id: profile.id, display_name: 'Sahara Co', country: 'CA', stripe_account_id: `acct_test_open_${stamp}`,
  }).select('id').single();
  ids.organizers.push(org.id);

  ev = await makeEvent(org.id, 'gala');
  ({ data: premium } = await supabase.from('ticket_tiers').insert({ event_id: ev.id, name: 'Premium', price_cents: 30000 }).select('id').single());
  ({ data: regular } = await supabase.from('ticket_tiers').insert({ event_id: ev.id, name: 'Regular', price_cents: 15000 }).select('id').single());

  table.T9 = await addTable(ev.id, 'Premium Table 9', 8, { tierId: premium.id, open: true, min: 2 });
  table.T10 = await addTable(ev.id, '10', 4, { tierId: regular.id });
});

after(async () => {
  for (const id of ids.events) {
    const { data: orders } = await supabase.from('orders').select('id').eq('event_id', id);
    for (const o of orders || []) await supabase.from('tickets').delete().eq('order_id', o.id);
    const { data: rs } = await supabase.from('reservations').select('id').eq('event_id', id);
    for (const r of rs || []) await supabase.from('reservation_items').delete().eq('reservation_id', r.id);
    await supabase.from('reservations').delete().eq('event_id', id);
  }
  for (const m of ids.maps) {
    await supabase.from('seats').delete().eq('venue_map_id', m);
    await supabase.from('tables').delete().eq('venue_map_id', m);
    await supabase.from('venue_maps').delete().eq('id', m);
  }
  // An event with a sale stays (the ledger pins it): archived, so it is never
  // listed — a published leftover in Toronto pushed real results out of
  // the nearby-events test.
  await supabase.from('events').update({ status: 'archived' }).in('id', ids.events);
  for (const id of ids.events) {
    await supabase.from('ticket_tiers').delete().eq('event_id', id);
    await supabase.from('events').delete().eq('id', id);
  }
  for (const id of ids.organizers) await supabase.from('organizers').delete().eq('id', id);
  for (const id of ids.profiles) await supabase.from('profiles').delete().eq('id', id);
  await new Promise((r) => server.close(r));
});

test('the map sends the open table by the place: minimum, left, prices — and no seat numbers', async () => {
  const res = await call('GET', `/public/events/${ev.slug}/seat-map`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const t9 = res.body.data.tables.find((t) => t.id === table.T9);
  const t10 = res.body.data.tables.find((t) => t.id === table.T10);
  assert.equal(t9.placesOpen, true);
  assert.equal(t9.placesMin, 2);
  assert.equal(t9.placesLeft, 8);
  assert.deepEqual(t9.placePrices, Array(8).fill(30000));
  assert.equal(t9.canBookWhole, false);
  assert.equal(t10.placesOpen, undefined, 'an ordinary table is unchanged');
  const numbers = (id) => res.body.data.seats.filter((s) => s.tableId === id).map((s) => s.number);
  assert.ok(numbers(table.T9).every((n) => n === null), 'no seat number leaves the server for an open table');
  assert.deepEqual(numbers(table.T10).sort(), ['1', '2', '3', '4']);
});

test('a numbered seat at the open table, or the table whole, is refused', async () => {
  const seat = await call('POST', `/public/events/${ev.slug}/hold`, { seatIds: [seatsAt['Premium Table 9'][0]] });
  assert.equal(seat.status, 400, JSON.stringify(seat.body));
  assert.match(seat.body.message, /open seating/);
  const whole = await call('POST', `/public/events/${ev.slug}/hold`, { tableId: table.T9 });
  assert.equal(whole.status, 400, JSON.stringify(whole.body));
  assert.match(whole.body.message, /open seating/);
  // Nor can a numbered seat ride along with places.
  const sneaky = await call('POST', `/public/events/${ev.slug}/hold`, {
    tables: [{ tableId: table.T9, quantity: 2 }], seatIds: [seatsAt['Premium Table 9'][7]],
  });
  assert.equal(sneaky.status, 400, JSON.stringify(sneaky.body));
});

test('fewer than the minimum is refused', async () => {
  const one = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 1 }] });
  assert.equal(one.status, 400, JSON.stringify(one.body));
  assert.match(one.body.message, /at least 2 guests/);
});

let mixed;
test('places at the open table and a numbered seat at another, in ONE hold', async () => {
  const res = await call('POST', `/public/events/${ev.slug}/hold`, {
    tables: [{ tableId: table.T9, quantity: 2 }], seatIds: [seatsAt['10'][0]],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.seatCount, 3);
  assert.equal(res.body.data.subtotalCents, 2 * 30000 + 15000);
  mixed = res.body.data;
  assert.equal(await statusOf(seatsAt['Premium Table 9'][0]), 'held', 'the first places, by position');
  assert.equal(await statusOf(seatsAt['Premium Table 9'][1]), 'held');
  assert.equal(await statusOf(seatsAt['10'][0]), 'held');

  // Given back to the cart (a replace or a restore) it is places again, not seats.
  const sel = await heldSelection(mixed.reservationId);
  assert.deepEqual(sel.tables, [{ tableId: table.T9, quantity: 2 }]);
  assert.deepEqual(sel.seatIds, [seatsAt['10'][0]]);
  assert.equal(sel.placeSeatIds.length, 2);

  // The map now has 6 places left there.
  const map = await call('GET', `/public/events/${ev.slug}/seat-map`);
  assert.equal(map.body.data.tables.find((t) => t.id === table.T9).placesLeft, 6);

  // Replacing the hold with the same selection works (the cart's "Update").
  const again = await call('POST', `/public/events/${ev.slug}/hold`, {
    tables: [{ tableId: table.T9, quantity: 3 }], seatIds: [seatsAt['10'][0]], replaces: mixed.reservationId,
  }, { 'x-replace-token': mixed.reservationToken });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(again.body.data.seatCount, 4);
  mixed = again.body.data;
});

test('the checkout, the holder forms and the cart name the open table, never a seat', async () => {
  const pricing = require('../../services/pricingService');
  const holders = require('../../services/ticketHolders');
  const q = await pricing.quoteReservation(mixed.reservationId);
  const { slots } = await holders.forCheckout(q);
  const places = slots.filter((s) => s.tierName === 'Premium').map((s) => s.place);
  assert.deepEqual(places, ['Table Premium Table 9', 'Table Premium Table 9', 'Table Premium Table 9']);
  const numbered = slots.find((s) => s.tierName === 'Regular');
  assert.equal(numbered.place, 'Table 10 · Seat 1', 'a numbered seat elsewhere keeps its number');

  const quote = await call('GET', `/public/reservations/${mixed.reservationId}/quote`, null, { 'x-access-token': mixed.reservationToken });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  const names = quote.body.data.tickets.map((l) => [l.name, l.quantity]);
  assert.deepEqual(names.sort(), [['Premium · Table Premium Table 9', 3], ['Regular', 1]]);

  const cart = await call('POST', '/public/cart', { tokens: [mixed.reservationToken] });
  assert.equal(cart.status, 200, JSON.stringify(cart.body));
  const item = cart.body.data.items.find((i) => i.reservationId === mixed.reservationId);
  const lines = item.lines.filter((l) => l.kind !== 'addon').map((l) => [l.kind, l.label, l.quantity]);
  assert.ok(lines.some((l) => l[0] === 'places' && l[1] === 'Table Premium Table 9' && l[2] === 3), JSON.stringify(lines));
  assert.equal(item.selection.tables[0].quantity, 3);
  assert.ok(!JSON.stringify(item).match(/Premium Table 9[^"]*[Ss]eat/), 'no seat named at the open table');
});

test('a buyer who cancels gives the places back; an expired hold does too', async () => {
  const before = (await call('GET', `/public/events/${ev.slug}/seat-map`)).body.data.tables.find((t) => t.id === table.T9).placesLeft;
  const h = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 2 }] });
  assert.equal(h.status, 201, JSON.stringify(h.body));
  const rel = await call('POST', `/public/reservations/${h.body.data.reservationId}/release`, {}, { 'x-access-token': h.body.data.reservationToken });
  assert.equal(rel.status, 200, JSON.stringify(rel.body));
  const afterRelease = (await call('GET', `/public/events/${ev.slug}/seat-map`)).body.data.tables.find((t) => t.id === table.T9).placesLeft;
  assert.equal(afterRelease, before);

  const h2 = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 2 }] });
  assert.equal(h2.status, 201, JSON.stringify(h2.body));
  await supabase.from('reservations').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', h2.body.data.reservationId);
  const { error } = await supabase.rpc('expire_stale_reservations');
  assert.ifError(error);
  const afterExpiry = (await call('GET', `/public/events/${ev.slug}/seat-map`)).body.data.tables.find((t) => t.id === table.T9).placesLeft;
  assert.equal(afterExpiry, before);
});

test('two buyers racing for the last places: exactly one gets them', async () => {
  const ev4 = await makeEvent(ids.organizers[0], 'race');
  const { data: t } = await supabase.from('ticket_tiers').insert({ event_id: ev4.id, name: 'Premium', price_cents: 30000 }).select('id').single();
  const race = await addTable(ev4.id, 'Race Table', 3, { tierId: t.id, open: true, min: 2 });
  const runs = await Promise.all(Array.from({ length: 6 }, () => call('POST', `/public/events/${ev4.slug}/hold`, { tables: [{ tableId: race, quantity: 2 }] })));
  const won = runs.filter((r) => r.status === 201);
  assert.equal(won.length, 1, runs.map((r) => r.status).join(','));
  assert.ok(runs.filter((r) => r.status !== 201).every((r) => [409, 400].includes(r.status)), runs.map((r) => `${r.status}:${r.body?.message}`).join(' | '));
  // One place is left; under the minimum, so the last one can be taken — once.
  const last = await Promise.all([1, 2, 3].map(() => call('POST', `/public/events/${ev4.slug}/hold`, { tables: [{ tableId: race, quantity: 1 }] })));
  assert.equal(last.filter((r) => r.status === 201).length, 1, last.map((r) => r.status).join(','));
  const { data: seatsNow } = await supabase.from('seats').select('status').eq('table_id', race);
  assert.equal(seatsNow.filter((s) => s.status === 'held').length, 3, 'never more held than the table has');
});

test('a refund, and a void made by a card refund or dispute, give the place back', async () => {
  const ev5 = await makeEvent(ids.organizers[0], 'refund');
  const { data: t } = await supabase.from('ticket_tiers').insert({ event_id: ev5.id, name: 'Premium', price_cents: 30000 }).select('id').single();
  await addTable(ev5.id, 'Refund Table', 4, { tierId: t.id, open: true, min: 1 });
  const [a, b] = seatsAt['Refund Table'];
  const s1 = await manual.recordSale({ eventId: ev5.id, seatIds: [a], buyer: { name: 'Refund Guest' }, method: 'cash', recordedBy: profileId });
  const { data: r } = await supabase.rpc('order_void_offline', {
    p_order_id: s1.order_id, p_organizer_id: null, p_actor: null, p_role: 'admin', p_kind: 'refund', p_reason: 'Guest cancelled',
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await statusOf(a), 'available');

  // The Stripe refund and dispute paths void the ticket itself.
  const s2 = await manual.recordSale({ eventId: ev5.id, seatIds: [b], buyer: { name: 'Card Guest' }, method: 'cash', recordedBy: profileId });
  const { error } = await supabase.from('tickets').update({ status: 'void' }).eq('order_id', s2.order_id);
  assert.ifError(error);
  assert.equal(await statusOf(b), 'available');
});

test('the door list and the ticket never carry a seat number at an open table', async () => {
  const ev6 = await makeEvent(ids.organizers[0], 'doorlist');
  const { data: t } = await supabase.from('ticket_tiers').insert({ event_id: ev6.id, name: 'Premium', price_cents: 30000 }).select('id').single();
  await addTable(ev6.id, 'Door Table 4', 4, { tierId: t.id, open: true, min: 1 });
  const sale = await manual.recordSale({ eventId: ev6.id, seatIds: [seatsAt['Door Table 4'][3]], buyer: { name: 'Door Guest' }, method: 'cash', recordedBy: profileId });
  const { data: door, error } = await supabase.rpc('event_door_list', { p_event_id: ev6.id, p_q: 'Door Guest' });
  assert.ifError(error);
  const entry = JSON.stringify(door);
  assert.match(entry, /"table": ?"Door Table 4"/);
  assert.match(entry, /"seat": ?null/);
  const [shown] = await tickets.forOrder(sale.order_id);
  assert.equal(shown.seat, null);
  assert.ok(!JSON.stringify(shown).includes('"4"'), 'the seat number is nowhere in the ticket');
});

test('when fewer than the minimum are left, the last places can still be booked', async () => {
  // Hold all but one of the remaining places elsewhere.
  const rest = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 4 }] });
  assert.equal(rest.status, 201, JSON.stringify(rest.body));
  const last = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 1 }] });
  assert.equal(last.status, 201, JSON.stringify(last.body));
  const full = await call('POST', `/public/events/${ev.slug}/hold`, { tables: [{ tableId: table.T9, quantity: 2 }] });
  assert.equal(full.status, 409, JSON.stringify(full.body));
  assert.match(full.body.message, /filled up/);
});

test('the ticket names the open table and no seat; a void gives the place back', async () => {
  const ev2 = await makeEvent(ids.organizers[0], 'door');
  const { data: t } = await supabase.from('ticket_tiers').insert({ event_id: ev2.id, name: 'Premium', price_cents: 30000 }).select('id').single();
  const open = await addTable(ev2.id, 'Family Table 3', 4, { tierId: t.id, open: true, min: 2 });
  const sale = await manual.recordSale({
    eventId: ev2.id, seatIds: [seatsAt['Family Table 3'][2]], buyer: { name: 'Open Guest' }, method: 'cash', recordedBy: profileId,
  });
  const { data: [row] } = await supabase.from('tickets')
    .select('seat_id, table_id, place_seat_id, issued_table_label, issued_seat_number').eq('order_id', sale.order_id);
  assert.deepEqual(row, {
    seat_id: null, table_id: open, place_seat_id: seatsAt['Family Table 3'][2],
    issued_table_label: 'Family Table 3', issued_seat_number: null,
  });
  const [shown] = await tickets.forOrder(sale.order_id);
  assert.equal(shown.seat, null);
  assert.equal(shown.table, 'Family Table 3');

  const { data: v } = await supabase.rpc('order_void_offline', {
    p_order_id: sale.order_id, p_organizer_id: null, p_actor: null, p_role: 'admin', p_kind: 'void', p_reason: 'Recorded in error',
  });
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(await statusOf(seatsAt['Family Table 3'][2]), 'available');
});

test('the map editor saves the setting with the table; a seating row is never open', async () => {
  const ev3 = await makeEvent(ids.organizers[0], 'editor');
  const { data: t } = await supabase.from('ticket_tiers').insert({ event_id: ev3.id, name: 'Floor', price_cents: 10000 }).select('id').single();
  const tables = [
    { label: 'Open 1', seatCount: 6, tierId: t.id, position: { x: 20, y: 20, rotation: 0 }, shape: 'round', placesOpen: true, placesMin: 3 },
    { label: 'Row A', seatCount: 6, tierId: t.id, position: { x: 50, y: 60, rotation: 0 }, shape: 'row', section: 'Balcony', row: 'A', placesOpen: true, placesMin: 2 },
  ];
  const { data: saved, error } = await supabase.rpc('save_venue_map', {
    p_event_id: ev3.id, p_layout: {}, p_tables: tables, p_expected_version: null, p_availability: null, p_actor: null,
  });
  assert.ifError(error);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const { data: map } = await supabase.from('venue_maps').select('id').eq('event_id', ev3.id).single();
  ids.maps.push(map.id);
  const { data: rows } = await supabase.from('tables').select('id, label, places_open, places_min').eq('venue_map_id', map.id).order('label');
  const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert.deepEqual([byLabel['Open 1'].places_open, byLabel['Open 1'].places_min], [true, 3]);
  assert.equal(byLabel['Row A'].places_open, false, 'a row is addressed by its seat numbers');

  // Saved again with the switch off: the table goes back to numbered seats.
  const again = tables.map((x) => ({ ...x, id: byLabel[x.label].id, ...(x.label === 'Open 1' ? { placesOpen: false } : {}) }));
  const { data: second, error: e2 } = await supabase.rpc('save_venue_map', {
    p_event_id: ev3.id, p_layout: {}, p_tables: again, p_expected_version: null, p_availability: null, p_actor: null,
  });
  assert.ifError(e2);
  assert.equal(second.ok, true, JSON.stringify(second));
  const { data: after1 } = await supabase.from('tables').select('places_open, places_min').eq('id', byLabel['Open 1'].id).single();
  assert.equal(after1.places_open, false);
});
