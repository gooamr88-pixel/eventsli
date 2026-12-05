const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../utils/appListings');

/**
 * Listings posted from the attendee app (2026-12-05): the limits, the times,
 * and what the app may do with a listing in each state.
 */
const NOW = new Date('2026-12-05T12:00:00Z');
const at = (startLocal, endLocal, timeZone = 'America/Toronto') => L.resolveTimes({ startLocal, endLocal, timeZone, now: NOW });

test('times are read on the venue clock, not the server clock', () => {
  const r = at('2026-12-20T19:00', '2026-12-20T22:00');
  assert.equal(r.ok, true);
  assert.equal(r.startsAt, '2026-12-21T00:00:00.000Z');   // 7 pm Toronto = midnight UTC
  const sydney = at('2026-12-20T19:00', '2026-12-20T22:00', 'Australia/Sydney');
  assert.equal(sydney.startsAt, '2026-12-20T08:00:00.000Z');
});

test('the end must come after the start', () => {
  const r = at('2026-12-20T19:00', '2026-12-20T19:00');
  assert.equal(r.ok, false);
  assert.equal(r.field, 'endLocal');
});

test('it must start at least an hour from now, and within a year', () => {
  assert.equal(at('2026-12-05T07:30', '2026-12-05T09:00').ok, false);       // 12:30 UTC, half an hour away
  assert.equal(at('2026-12-05T09:00', '2026-12-05T10:00').ok, true);        // 14:00 UTC
  assert.match(at('2028-01-10T10:00', '2028-01-10T12:00').message, /year/);
});

test('a listing may run for up to 14 days', () => {
  assert.equal(at('2026-12-20T10:00', '2027-01-03T10:00').ok, true);
  assert.match(at('2026-12-20T10:00', '2027-01-03T10:01').message, /14 days/);
});

test('nonsense times and unknown zones are refused, never stored', () => {
  assert.equal(at('2026-02-30T10:00', '2026-03-01T10:00').ok, false);
  assert.equal(at('tomorrow', '2026-12-20T10:00').ok, false);
  assert.equal(at('2026-12-20T10:00', '2026-12-20T12:00', 'Mars/Olympus').ok, false);
});

test('limits: new per day and live at once stop a new listing', () => {
  assert.equal(L.canCreate({ newToday: 4, waiting: 0, live: 9 }).ok, true);
  assert.equal(L.canCreate({ newToday: L.LIMITS.NEW_PER_DAY, waiting: 0, live: 0 }).ok, false);
  assert.equal(L.canCreate({ newToday: 0, waiting: 0, live: L.LIMITS.LIVE }).ok, false);
});

test('limits: no more than three waiting for review at once', () => {
  assert.equal(L.canSubmit({ waiting: 2, live: 0 }).ok, true);
  const r = L.canSubmit({ waiting: 3, live: 0 });
  assert.equal(r.ok, false);
  assert.match(r.message, /waiting for review/);
});

test('what the app may do in each state', () => {
  const row = (status, over = {}) => L.shape({
    id: 'e1', status, starts_at: '2026-12-21T00:00:00Z', ends_at: '2026-12-21T03:00:00Z', timezone: 'America/Toronto', ...over,
  }, NOW);
  assert.deepEqual(
    ['draft', 'pending_review', 'rejected', 'published', 'archived'].map((s) => [row(s).stage, row(s).canEdit, row(s).canSubmit, row(s).canTakeDown]),
    [['draft', true, true, false], ['waiting', true, false, false], ['declined', true, true, false], ['live', false, false, true], ['removed', false, false, false]],
  );
  assert.equal(row('published', { ends_at: '2026-12-01T00:00:00Z' }).stage, 'over');
  assert.equal(row('rejected', { rejection_reason: 'Add a real address' }).rejectionReason, 'Add a real address');
  assert.equal(row('draft', { rejection_reason: 'old' }).rejectionReason, null);
  assert.equal(row('draft').startLocal, '2026-12-20T19:00');
});

test('a half pin is never written: both coordinates or neither', () => {
  assert.deepEqual(L.columnsFrom({ venueLat: 43.6, venueLng: null }, { partial: true }), { venue_lat: null, venue_lng: null });
  assert.deepEqual(L.columnsFrom({ venueLat: 43.6, venueLng: -79.4 }, { partial: true }), { venue_lat: 43.6, venue_lng: -79.4 });
  assert.deepEqual(L.columnsFrom({ title: '  Book fair ' }, { partial: true }), { title: 'Book fair' });
});

test('the controller forces a display-only listing that waits for review', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'appListingController.js'), 'utf8');
  assert.match(src, /listing_type: 'display_only'/);
  assert.match(src, /created_via: 'app'/);
  assert.match(src, /accepts_stripe: false,\s*accepts_manual: false/);
  // Into the queue; published only by the trusted-host switch (off by
  // default, 2026-12-05 — tested in discoveryQuality.test.js).
  assert.match(src, /status: live \? 'published' : 'pending_review'/);
  // The content rule: the declaration, the dashboard's own blockers, the screen.
  assert.match(src, /contentRule\.readDeclaration/);
  assert.match(src, /submission\.blockersFor/);
  assert.match(src, /contentReview\.screenEvent/);
  // Only the app's own listings.
  assert.match(src, /\.eq\('created_via', 'app'\)/);
});

test('the migration keeps an app listing display-only in the database', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'migrations', '20270105090000_app_listings.sql'), 'utf8');
  assert.match(sql, /CHECK \(created_via <> 'app' OR listing_type = 'display_only'\)/);
});
