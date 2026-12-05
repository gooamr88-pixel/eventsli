const { test } = require('node:test');
const assert = require('node:assert/strict');

// Tonight (Live Guide plan §5): every event is placed on its OWN clock, the
// weekend is the country's, and midnight means "no time entered".
const {
  placeEvent, weekendDays, localParts, chooseArea, ctaFor, group,
} = require('../services/tonight');

// Thursday 3 December 2026, 16:00 in Cairo (UTC+2) = 14:00 UTC.
const NOW = Date.parse('2026-12-03T14:00:00Z');
const cairo = (local, extra = {}) => ({
  starts_at: new Date(Date.parse(`${local}+02:00`)).toISOString(),
  ends_at: null, timezone: 'Africa/Cairo', country: 'EG', city: 'Cairo', ...extra,
});
const section = (e, now = NOW) => placeEvent(e, now)?.section ?? null;

test('local parts follow the event zone, not the server', () => {
  const p = localParts(Date.parse('2026-12-03T22:30:00Z'), 'Africa/Cairo');
  assert.deepEqual([p.date, p.hour, p.minute, p.weekday], ['2026-12-04', 0, 30, 5]);
});

test('starting within three hours is "soon", with minutes to go', () => {
  const p = placeEvent(cairo('2026-12-03T18:00:00'), NOW);
  assert.equal(p.section, 'soon');
  assert.equal(p.startsInMin, 120);
});

test('a short show already on is "soon" and live', () => {
  const p = placeEvent(cairo('2026-12-03T15:00:00', { ends_at: '2026-12-03T17:00:00Z' }), NOW);
  assert.equal(p.section, 'soon');
  assert.equal(p.live, true);
});

test('a festival running for days is "tonight", ongoing — not starting soon', () => {
  const p = placeEvent(cairo('2026-12-01T10:00:00', { ends_at: '2026-12-06T20:00:00Z' }), NOW);
  assert.equal(p.section, 'tonight');
  assert.equal(p.ongoing, true);
});

test('later today is tonight; after midnight before 5 AM is still tonight', () => {
  assert.equal(section(cairo('2026-12-03T21:00:00')), 'tonight');
  assert.equal(section(cairo('2026-12-04T01:30:00')), 'tonight');
  assert.equal(section(cairo('2026-12-04T19:00:00')), 'tomorrow');
});

test('a date with no time (midnight) is the day, never "soon" or "after midnight"', () => {
  const today = placeEvent(cairo('2026-12-03T00:00:00'), NOW);
  assert.equal(today.section, 'tonight');
  assert.equal(today.untimed, true);
  assert.equal(section(cairo('2026-12-04T00:00:00')), 'tomorrow');
  // 23:00 Thursday with a date-only Friday: one hour to midnight, still "tomorrow", never "soon".
  assert.equal(section(cairo('2026-12-04T00:00:00'), Date.parse('2026-12-03T21:00:00Z')), 'tomorrow');
});

test('the weekend is Friday–Saturday in Egypt, Saturday–Sunday in Canada', () => {
  assert.deepEqual(weekendDays('EG'), [5, 6]);
  assert.deepEqual(weekendDays('CA'), [6, 0]);
  // Thursday in Cairo: Friday is tomorrow, Saturday is the weekend, Sunday is "next".
  assert.equal(section(cairo('2026-12-04T20:00:00')), 'tomorrow');
  assert.equal(section(cairo('2026-12-05T20:00:00')), 'weekend');
  assert.equal(section(cairo('2026-12-06T20:00:00')), 'next');
  // Thursday in Toronto (09:00 local): Saturday and Sunday are the weekend.
  const toronto = (local) => ({ starts_at: new Date(Date.parse(`${local}-05:00`)).toISOString(), timezone: 'America/Toronto', country: 'CA' });
  assert.equal(section(toronto('2026-12-05T20:00:00')), 'weekend');
  assert.equal(section(toronto('2026-12-06T20:00:00')), 'weekend');
});

test('over, or more than a month away, is not on Tonight', () => {
  assert.equal(placeEvent(cairo('2026-12-02T20:00:00', { ends_at: '2026-12-02T21:00:00Z' }), NOW), null);
  assert.equal(placeEvent(cairo('2027-02-20T20:00:00'), NOW), null);
});

test('"tonight" is the venue\'s tonight even when the server is elsewhere', () => {
  // 02:00 UTC Friday = 21:00 Thursday in Toronto: a 22:00 Toronto show is soon.
  const now = Date.parse('2026-12-04T02:00:00Z');
  const show = { starts_at: '2026-12-04T03:00:00Z', timezone: 'America/Toronto', country: 'CA' };
  assert.equal(section(show, now), 'soon');
  // 01:00 Friday in Toronto, four hours away: after midnight, still tonight.
  const later = { starts_at: '2026-12-04T06:00:00Z', timezone: 'America/Toronto', country: 'CA' };
  assert.equal(section(later, now), 'tonight');
});

test('the button matches the event and never invents a sale', () => {
  assert.equal(ctaFor({ displayOnly: true }), 'info');
  assert.equal(ctaFor({ availability: { soldOut: true }, fromPriceCents: 500 }), 'soldout');
  assert.equal(ctaFor({ fromPriceCents: 0 }), 'free');
  assert.equal(ctaFor({ fromPriceCents: 500, admissionType: 'general' }), 'tickets');
  assert.equal(ctaFor({ fromPriceCents: 500, admissionType: 'reserved' }), 'seats');
});

test('sections sort by start time, with long-running events after timed ones', () => {
  const rows = [
    cairo('2026-12-03T22:00:00', { id: 'b' }),
    cairo('2026-12-01T10:00:00', { id: 'long', ends_at: '2026-12-08T10:00:00Z' }),
    cairo('2026-12-03T20:00:00', { id: 'a' }),
  ];
  const g = group(rows.map((row) => ({ row, place: placeEvent(row, NOW), distance: null })));
  assert.deepEqual(g.tonight.map((p) => p.row.id), ['a', 'b', 'long']);
});

test('a quiet city widens to its country, and says so', () => {
  const rows = [
    cairo('2026-12-03T21:00:00', { id: 'cairo' }),
    cairo('2026-12-03T21:00:00', { id: 'alex1', city: 'Alexandria' }),
    cairo('2026-12-03T22:00:00', { id: 'alex2', city: 'Alexandria' }),
    cairo('2026-12-04T20:00:00', { id: 'giza', city: 'Giza' }),
  ];
  const r = chooseArea(rows, { city: 'cairo', now: NOW });
  assert.deepEqual(r.widened, { kind: 'country', country: 'EG' });
  assert.equal(r.groups.tonight.length + r.groups.tomorrow.length, 4);

  const busy = chooseArea([...rows.slice(0, 1), cairo('2026-12-03T22:00:00', { id: 'c2' }), cairo('2026-12-04T20:00:00', { id: 'c3' })], { city: 'Cairo', now: NOW });
  assert.equal(busy.widened, null);
});

test('near me widens 30 → 80 → 250 km and never further', () => {
  const rows = [
    cairo('2026-12-03T21:00:00', { id: 'a', km: 50 }),
    cairo('2026-12-03T21:00:00', { id: 'b', km: 70 }),
    cairo('2026-12-03T21:00:00', { id: 'c', km: 75 }),
    cairo('2026-12-03T21:00:00', { id: 'far', km: 900 }),
  ];
  const r = chooseArea(rows, { lat: 30, lng: 31, now: NOW, measure: (row) => row.km });
  assert.deepEqual(r.widened, { kind: 'radius', radiusKm: 80 });
  assert.deepEqual(r.groups.tonight.map((p) => p.row.id).sort(), ['a', 'b', 'c']);

  const none = chooseArea([rows[3]], { lat: 30, lng: 31, now: NOW, measure: (row) => row.km });
  assert.equal(none.groups.tonight.length, 0);
});

// ── Final review, 2026-12-04 ────────────────────────────────────────────────

test('the same instant is "tonight" in one zone and "tomorrow" in another', () => {
  // 01:00 UTC on Fri 4 Dec: 03:00 in Cairo (Friday), 20:00 Thursday in Toronto.
  const at = Date.parse('2026-12-04T01:00:00Z');
  const now = Date.parse('2026-12-03T14:00:00Z'); // 16:00 Cairo, 09:00 Toronto
  assert.equal(section({ starts_at: new Date(at).toISOString(), ends_at: null, timezone: 'Africa/Cairo', country: 'EG' }, now), 'tonight'); // 3 AM after tonight
  assert.equal(section({ starts_at: new Date(at).toISOString(), ends_at: null, timezone: 'America/Toronto', country: 'CA' }, now), 'tonight'); // 8 PM today
  const later = Date.parse('2026-12-04T09:00:00Z'); // 11:00 Cairo Friday, 04:00 Toronto Friday
  assert.equal(section({ starts_at: new Date(later).toISOString(), ends_at: null, timezone: 'Africa/Cairo', country: 'EG' }, now), 'tomorrow');
  assert.equal(section({ starts_at: new Date(later).toISOString(), ends_at: null, timezone: 'America/Toronto', country: 'CA' }, now), 'tonight'); // before 5 AM
});

test('daylight saving: the local date is read on the zone clock, not by adding hours', () => {
  // Toronto falls back on Sun 1 Nov 2026. Sat 31 Oct 12:00 local; an event Sun 1 Nov 23:30 local.
  const now = Date.parse('2026-10-31T16:00:00Z');
  const sun = { starts_at: '2026-11-02T04:30:00Z', ends_at: null, timezone: 'America/Toronto', country: 'CA' };
  assert.equal(localParts(Date.parse(sun.starts_at), 'America/Toronto').date, '2026-11-01');
  assert.equal(section(sun, now), 'tomorrow');
});

test('sort: what has a start comes before the long-running, then by start, then nearest', () => {
  const rows = [
    cairo('2026-12-01T10:00:00', { id: 'fair', ends_at: '2026-12-10T20:00:00Z' }),
    cairo('2026-12-03T21:00:00', { id: 'late-near', km: 2 }),
    cairo('2026-12-03T20:00:00', { id: 'early-far', km: 20 }),
    cairo('2026-12-03T21:00:00', { id: 'late-far', km: 9 }),
  ];
  const g = group(rows.map((row) => ({ row, place: placeEvent(row, NOW), distance: row.km ?? null })));
  assert.deepEqual(g.tonight.map((p) => p.row.id), ['early-far', 'late-near', 'late-far', 'fair']);
});

test('a city is matched with its country: Alexandria, Egypt is not Alexandria, Virginia', () => {
  const rows = [
    cairo('2026-12-03T21:00:00', { id: 'eg1', city: 'Alexandria' }),
    cairo('2026-12-03T22:00:00', { id: 'eg2', city: 'Alexandria' }),
    cairo('2026-12-04T20:00:00', { id: 'eg3', city: 'Alexandria' }),
    { starts_at: '2026-12-04T00:00:00Z', ends_at: null, timezone: 'America/New_York', country: 'US', city: 'Alexandria', id: 'us1' },
  ];
  const r = chooseArea(rows, { city: 'Alexandria', country: 'EG', now: NOW });
  const ids = Object.values(r.groups).flat().map((p) => p.row.id);
  assert.ok(!ids.includes('us1'));
  assert.equal(r.widened, null);
});

test('widening to the country stays inside the country', () => {
  const rows = [
    cairo('2026-12-03T21:00:00', { id: 'giza', city: 'Giza' }),
    cairo('2026-12-03T22:00:00', { id: 'alex', city: 'Alexandria' }),
    cairo('2026-12-04T20:00:00', { id: 'aswan', city: 'Aswan' }),
    { starts_at: '2026-12-03T19:00:00Z', ends_at: null, timezone: 'Asia/Riyadh', country: 'SA', city: 'Riyadh', id: 'ksa' },
  ];
  const r = chooseArea(rows, { city: 'Cairo', country: 'EG', now: NOW });
  assert.deepEqual(r.widened, { kind: 'country', country: 'EG' });
  assert.ok(!Object.values(r.groups).flat().some((p) => p.row.id === 'ksa'));
});

test('an event that is over, or more than 30 days off, is not listed', () => {
  assert.equal(section(cairo('2026-12-03T10:00:00', { ends_at: '2026-12-03T13:59:00Z' })), null);
  assert.equal(section(cairo('2027-01-10T20:00:00')), null);
});
