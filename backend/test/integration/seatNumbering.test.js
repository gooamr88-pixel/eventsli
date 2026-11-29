const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

// Sets DISABLE_RATE_LIMIT before the app builds its limiters. Must come first.
require('../helpers/testEnv');
const { supabase } = require('../../config/supabase');
const venue = require('../../services/venueService');

/**
 * Theatre seat numbering and a ticket type per seat (migration
 * 20261223090000, the owner's theatre plans, 2026-11-28).
 *
 *   • a seat's INDEX is where it is drawn (1..n); its NUMBER is the label:
 *     28, 26 … 2 — or 101 … 114 — as the organizer numbers the row;
 *   • renumbering moves only seats nobody has; a save that would change a
 *     booked seat's number is refused, and changes nothing;
 *   • a seat with a type of its own sells as that type, at that type's price.
 */
const stamp = Date.now();
const ids = {};

const row = (over = {}) => ({
  label: 'L', seatCount: 14, priceCents: null, seatPriceCents: 5000, isPrivate: false,
  position: { x: 30, y: 50, rotation: 0 }, shape: 'row', ...over,
});

const seatsOf = async (label) => {
  const map = await venue.getMapForOrganizer(ids.event);
  const t = map.tables.find((x) => x.label === label);
  return { table: t, seats: [...t.seats].sort((a, b) => a.index - b.index), version: map.version };
};

before(async () => {
  const { data: profile } = await supabase.from('profiles').insert({
    email: `seatnum-${stamp}@eventsli-test.invalid`, full_name: 'Numbering Test', role: 'organizer',
  }).select('id').single();
  ids.profile = profile.id;
  const { data: org } = await supabase.from('organizers').insert({
    owner_user_id: profile.id, display_name: 'Numbering Co', country: 'CA',
  }).select('id').single();
  ids.organizer = org.id;
  const { data: terms } = await supabase.from('terms_versions')
    .select('id').eq('audience', 'organizer').eq('is_current', true).single();
  await supabase.from('terms_acceptances').insert({ user_id: profile.id, terms_id: terms.id });
  const { data: ev, error } = await supabase.from('events').insert({
    organizer_id: org.id, slug: `seatnum-${stamp}`, title: 'Seat Numbering Test',
    country: 'CA', timezone: 'America/Toronto',
    starts_at: new Date(Date.now() + 40 * 86400e3).toISOString(),
    ends_at: new Date(Date.now() + 40 * 86400e3 + 3600e3).toISOString(),
    currency: 'CAD', status: 'published', terms_accepted_id: terms.id, purchase_mode: 'seat_only',
  }).select('id').single();
  if (error) throw new Error(`seed: ${error.message}`);
  ids.event = ev.id;
  const { data: tiers, error: tierError } = await supabase.from('ticket_tiers').insert([
    { event_id: ev.id, name: `Standard ${stamp}`, price_cents: 5000 },
    { event_id: ev.id, name: `Gold ${stamp}`, price_cents: 9000 },
  ]).select('id, name');
  if (tierError) throw new Error(`seed tiers: ${tierError.message}`);
  ids.standard = tiers.find((t) => t.name.startsWith('Standard')).id;
  ids.gold = tiers.find((t) => t.name.startsWith('Gold')).id;
});

after(async () => {
  if (ids.event) {
    const { data: rs } = await supabase.from('reservations').select('id').eq('event_id', ids.event);
    for (const r of rs || []) await supabase.from('reservation_items').delete().eq('reservation_id', r.id);
    await supabase.from('reservations').delete().eq('event_id', ids.event);
    const { data: m } = await supabase.from('venue_maps').select('id').eq('event_id', ids.event).maybeSingle();
    if (m) {
      await supabase.from('seats').delete().eq('venue_map_id', m.id);
      await supabase.from('tables').delete().eq('venue_map_id', m.id);
    }
    await supabase.from('venue_maps').delete().eq('event_id', ids.event);
    await supabase.from('ticket_tiers').delete().eq('event_id', ids.event);
    await supabase.from('events').delete().eq('id', ids.event);
  }
  if (ids.organizer) await supabase.from('organizers').delete().eq('id', ids.organizer);
  if (ids.profile) {
    await supabase.from('terms_acceptances').delete().eq('user_id', ids.profile);
    await supabase.from('profiles').delete().eq('id', ids.profile);
  }
});

test('a theatre side block: index 1..14 left to right, numbered 28, 26 … 2', async () => {
  await venue.saveMap(ids.event, {
    layout: {},
    tables: [row({ tierId: ids.standard, seatStart: 2, seatStep: 2, seatReverse: true })],
  });
  const { table, seats } = await seatsOf('L');
  ids.row = table.id;
  assert.deepEqual(seats.map((s) => s.index), Array.from({ length: 14 }, (_, i) => i + 1));
  assert.deepEqual(seats.map((s) => s.number), ['28', '26', '24', '22', '20', '18', '16', '14', '12', '10', '8', '6', '4', '2']);
  assert.equal(table.seatStart, 2);
  assert.equal(table.seatStep, 2);
  assert.equal(table.seatReverse, true);
});

test('renumbering a row nobody has booked keeps every seat, in place', async () => {
  const before_ = await seatsOf('L');
  await venue.saveMap(ids.event, {
    layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatStart: 101 })],
  });
  const { seats } = await seatsOf('L');
  assert.deepEqual(seats.map((s) => s.number), Array.from({ length: 14 }, (_, i) => String(101 + i)));
  assert.deepEqual(seats.map((s) => s.id), before_.seats.map((s) => s.id), 'the same seats, the same order');
});

test('growing a right-to-left row renumbers it from the new end', async () => {
  await venue.saveMap(ids.event, {
    layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatStart: 1, seatReverse: true })],
  });
  await venue.saveMap(ids.event, {
    layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatCount: 16, seatStart: 1, seatReverse: true })],
  });
  const { seats } = await seatsOf('L');
  assert.equal(seats.length, 16);
  assert.equal(seats[0].number, '16');
  assert.equal(seats[15].number, '1');
  assert.equal(seats[15].index, 16);
});

test('a booked seat keeps its number: a save that would change it is refused, whole', async () => {
  // Back to 1 … 14 left to right, then hold seat 3.
  await venue.saveMap(ids.event, { layout: {}, tables: [row({ id: ids.row, tierId: ids.standard })] });
  const start = await seatsOf('L');
  const seat3 = start.seats.find((s) => s.number === '3');
  const { data: held } = await supabase.rpc('hold_seats', {
    p_event_id: ids.event, p_user_id: null, p_seat_ids: [seat3.id], p_ttl_minutes: 30,
  });
  assert.ok(held.reservation_id, `hold: ${JSON.stringify(held)}`);
  try {
    await assert.rejects(
      () => venue.saveMap(ids.event, {
        layout: { marker: 1 }, tables: [row({ id: ids.row, tierId: ids.standard, seatStart: 101 })],
      }),
      (err) => err.code === 'CONFLICT' && /seat numbers cannot change/i.test(err.message),
    );
    const now = await seatsOf('L');
    assert.deepEqual(now.seats.map((s) => s.number), start.seats.map((s) => s.number), 'nothing renumbered');
    assert.equal(now.version, start.version, 'the version stands still');

    // Growing a LEFT-to-right row leaves seat 3 as 3: allowed.
    await venue.saveMap(ids.event, { layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatCount: 15 })] });
    const grown = await seatsOf('L');
    assert.equal(grown.seats.find((s) => s.id === seat3.id).number, '3');
    assert.equal(grown.seats[14].number, '15');
  } finally {
    await supabase.rpc('release_reservation', { p_reservation_id: held.reservation_id });
  }
});

test('seats with a ticket type of their own sell as it, at its price', async () => {
  await venue.saveMap(ids.event, {
    layout: {},
    tables: [row({ id: ids.row, tierId: ids.standard, seatCount: 15, seatTiers: { 8: ids.gold, 9: ids.gold, 99: ids.gold, 3: 'nope' } })],
  });
  let { table, seats } = await seatsOf('L');
  assert.deepEqual(table.seatTiers, { 8: ids.gold, 9: ids.gold }, 'only real seats and real ids are kept');
  for (const s of seats) {
    const gold = s.index === 8 || s.index === 9;
    assert.equal(s.tierId, gold ? ids.gold : ids.standard, `seat ${s.index}`);
    assert.equal(s.priceOverrideCents, gold ? null : 5000, `seat ${s.index}: its own type's price, or the row's seat price`);
  }

  // Cleared: every seat back to the row's type and price.
  await venue.saveMap(ids.event, { layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatCount: 15 })] });
  ({ table, seats } = await seatsOf('L'));
  assert.equal(table.seatTiers, null);
  assert.ok(seats.every((s) => s.tierId === ids.standard && s.priceOverrideCents === 5000));
});

test('a seat type from another event is refused', async () => {
  const { data: other } = await supabase.from('ticket_tiers').select('id, event_id').neq('event_id', ids.event).limit(1);
  if (!other?.length) return;
  await assert.rejects(
    () => venue.saveMap(ids.event, {
      layout: {}, tables: [row({ id: ids.row, tierId: ids.standard, seatCount: 15, seatTiers: { 1: other[0].id } })],
    }),
    (err) => err.code === 'VALIDATION_ERROR' && /different event/i.test(err.message),
  );
});

test('numbering out of range is said by name before the database', async () => {
  await assert.rejects(
    () => venue.saveMap(ids.event, { layout: {}, tables: [row({ id: ids.row, seatCount: 15, seatStart: 10000 })] }),
    (err) => err.code === 'VALIDATION_ERROR' && /start at a whole number/i.test(err.message),
  );
  await assert.rejects(
    () => venue.saveMap(ids.event, { layout: {}, tables: [row({ id: ids.row, seatCount: 15, seatStep: 3 })] }),
    (err) => err.code === 'VALIDATION_ERROR' && /count by 1, or by 2/i.test(err.message),
  );
});

test('a seat inserted without an index gets the one its number implies', async () => {
  const { data: t } = await supabase.from('tables').select('venue_map_id').eq('id', ids.row).single();
  const { data: s, error } = await supabase.from('seats').insert({
    venue_map_id: t.venue_map_id, table_id: ids.row, section_key: 'Script', row_label: 'Z', seat_number: '42',
  }).select('id, seat_index').single();
  assert.equal(error, null);
  assert.equal(s.seat_index, 42);
  await supabase.from('seats').delete().eq('id', s.id);
});

test('every seat of a saved row has an index', async () => {
  const { data: seats } = await supabase.from('seats').select('seat_index, seat_number').eq('table_id', ids.row);
  assert.ok(seats.every((s) => Number.isInteger(s.seat_index)));
});
