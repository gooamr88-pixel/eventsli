const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Sets DISABLE_RATE_LIMIT before the app builds its limiters. Must come first.
require('../helpers/testEnv');

const { supabase } = require('../../config/supabase');
const app = require('../../app');

/**
 * The event lifecycle, end to end, against the real database.
 *
 * What this proves that a unit test cannot: that the field allowlist actually
 * stops an organizer setting their own commission, that the review loop really
 * blocks self-publishing, that the price freeze is enforced by Postgres rather
 * than by a controller someone can route around.
 */

let server; let baseUrl;
const cleanup = { profiles: [], organizers: [], events: [] };

const PASSWORD = 'a-perfectly-long-passphrase';
// The content rule's answer (2026-12-04): not built around any of the four.
const CLEAN = { alcohol: false, gambling: false, adult: false, drugs: false };
const stamp = Date.now();
const ORG_EMAIL = `org-${stamp}@eventsli-test.invalid`;
const ADMIN_EMAIL = `adm-${stamp}@eventsli-test.invalid`;

// What organization setup asks for before the first event (organizerRoutes.js).
// Without it every POST /events is ORGANIZER_SETUP_REQUIRED.
const ORG_SETUP = {
  legalName: 'Test Events Company Ltd.',
  description: 'Runs the events this integration suite creates and deletes.',
  acceptPolicies: true,
};

function client() {
  let cookie = null;
  return async function call(method, path, body) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

const organizer = client();
const admin = client();
let eventId;

before(async () => {
  // This suite tests the admin review loop, which is off by default since
  // 015a35a — see test/helpers/reviewMode.js.
  await require('../helpers/reviewMode').requireReview();
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const o = await organizer('POST', '/auth/register', {
    email: ORG_EMAIL, password: PASSWORD, fullName: 'Org Owner',
  });
  cleanup.profiles.push(o.body.data.id);
  // Registering no longer signs in: confirm the address as the emailed code
  // would, then sign in.
  await supabase.from('profiles').update({ email_verified_at: new Date().toISOString() }).eq('id', o.body.data.id);
  await organizer('POST', '/auth/login', { email: ORG_EMAIL, password: PASSWORD });

  const a = await admin('POST', '/auth/register', {
    email: ADMIN_EMAIL, password: PASSWORD, fullName: 'Admin Person',
  });
  cleanup.profiles.push(a.body.data.id);
  // Promoted directly: there is no self-service path to admin, by design.
  await supabase.from('profiles')
    .update({ role: 'admin', email_verified_at: new Date().toISOString() })
    .eq('id', a.body.data.id);
  await admin('POST', '/auth/login', { email: ADMIN_EMAIL, password: PASSWORD });
});

after(async () => {
  for (const id of cleanup.events) await supabase.from('events').delete().eq('id', id);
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

test('creating an organizer profile grants the organizer role', async () => {
  const before = await organizer('GET', '/auth/me');
  assert.equal(before.body.data.role, 'attendee');

  const res = await organizer('POST', '/organizer', {
    displayName: 'Test Events Co', ...ORG_SETUP, country: 'CA',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  cleanup.organizers.push(res.body.data.id);

  // A way to be paid, so an event can be submitted (PAYMENT_METHOD_REQUIRED).
  // Manual rather than Stripe: it needs no third party.
  const method = await organizer('POST', '/organizer/payment-methods', {
    kind: 'e_transfer', label: 'Interac e-Transfer', instructions: 'Send to pay@eventsli-test.invalid',
  });
  assert.equal(method.status, 201, JSON.stringify(method.body));

  // The role must be live on the very next request — the access cache is
  // invalidated explicitly for exactly this reason.
  const after_ = await organizer('GET', '/auth/me');
  assert.equal(after_.body.data.role, 'organizer');
  assert.equal(after_.body.data.isOrganizer, true);
});

test('currency is derived from the event country, not chosen', async () => {
  const res = await organizer('POST', '/events', {
    title: 'Integration Test Gala',
    country: 'CA',
    // Submitting refuses an event with no venue, address and city — buyers need
    // to know where to go, and the city places it in "events near me".
    venueName: 'Integration Hall', venueAddress: '1 Test Street', city: 'Toronto',
    timezone: 'America/Toronto',
    startsAt: new Date(Date.now() + 30 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 30 * 86400e3 + 4 * 3600e3).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  eventId = res.body.data.id;
  cleanup.events.push(eventId);
  const channel = await organizer('PATCH', `/events/${eventId}`, { acceptsManual: true });
  assert.equal(channel.status, 200, JSON.stringify(channel.body));

  assert.equal(res.body.data.currency, 'CAD', 'a Canadian event must be priced in CAD');
  assert.equal(res.body.data.status, 'draft');
  assert.equal(res.body.data.fees.commissionPct, 1.5);
  assert.equal(res.body.data.fees.paymentFeeMode, 'auto');
  assert.match(res.body.data.slug, /^integration-test-gala/);
});

test('a US event is priced in USD', async () => {
  const res = await organizer('POST', '/events', {
    title: 'US Test Event',
    country: 'US',
    timezone: 'America/New_York',
    startsAt: new Date(Date.now() + 40 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 40 * 86400e3 + 3600e3).toISOString(),
  });
  assert.equal(res.status, 201);
  cleanup.events.push(res.body.data.id);
  assert.equal(res.body.data.currency, 'USD');
});

test('a venue to be announced, or a home with a unit and postal code: all optional but the city', async () => {
  // 2026-11-22, the owner: "the address may be somewhere like a home … all
  // optional if the place is unknown". Only the city is required to submit.
  const res = await organizer('POST', '/events', {
    title: 'Living Room Concert', country: 'CA', city: 'Toronto', timezone: 'America/Toronto',
    venueAddressLine2: '  Apt 4B  ', venueRegion: 'ON', venuePostalCode: 'M4K 1N2', venueDirections: 'Ring buzzer 12',
    startsAt: new Date(Date.now() + 35 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 35 * 86400e3 + 3600e3).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = res.body.data.id;
  cleanup.events.push(id);
  assert.equal(res.body.data.venueAddressLine2, 'Apt 4B', 'trimmed');
  assert.equal(res.body.data.venuePostalCode, 'M4K 1N2');
  assert.equal(res.body.data.venueAddressFull, 'Apt 4B, Toronto, ON M4K 1N2');

  // A blank clears a part rather than storing an empty string.
  const cleared = await organizer('PATCH', `/events/${id}`, { venuePostalCode: '   ', acceptsManual: true });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  const { data: row } = await supabase.from('events').select('venue_postal_code, venue_region').eq('id', id).single();
  assert.equal(row.venue_postal_code, null);
  assert.equal(row.venue_region, 'ON');
  const tooLong = await organizer('PATCH', `/events/${id}`, { venuePostalCode: 'X'.repeat(21) });
  assert.equal(tooLong.status, 400);

  // No venue name, no street: it can still go to review.
  await organizer('POST', `/events/${id}/accept-terms`);
  await organizer('POST', `/events/${id}/content-declaration`, CLEAN);
  const submitted = await organizer('POST', `/events/${id}/submit`);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data.status, 'pending_review');
});

test('an unsupported country is refused rather than defaulted', async () => {
  // Russia is under comprehensive sanctions: not in the markets table at all.
  const res = await organizer('POST', '/events', {
    title: 'Nowhere Event',
    country: 'RU',
    timezone: 'Europe/Moscow',
    startsAt: new Date(Date.now() + 20 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 20 * 86400e3 + 3600e3).toISOString(),
  });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /not open/, 'the message should say the country is not open');
});

test('an open country outside North America is priced in its own currency', async () => {
  const res = await organizer('POST', '/events', {
    title: 'Cairo Event',
    country: 'EG',
    timezone: 'Africa/Cairo',
    startsAt: new Date(Date.now() + 20 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 20 * 86400e3 + 3600e3).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  cleanup.events.push(res.body.data.id);
  assert.equal(res.body.data.currency, 'EGP');
});

// ── BRD §05 — the commission is the admin's, and only the admin's ───────────

test('an organizer cannot set their own commission', async () => {
  const res = await organizer('PATCH', `/events/${eventId}`, { commission_pct: 0 });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body.meta.deniedFields, ['commission_pct']);
  // Told, not silently ignored: a 200 here would have them believing it worked.
  assert.match(res.body.message, /cannot change/i);
});

test('an organizer cannot set the tax or the payment fee either', async () => {
  const res = await organizer('PATCH', `/events/${eventId}`, {
    event_tax_pct: 0, payment_fee_pct: 0, payment_fee_mode: 'manual',
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.meta.deniedFields.length, 3);
});

test('an organizer CAN choose who bears the payment fee', async () => {
  const res = await organizer('PATCH', `/events/${eventId}`, { feeBearer: 'organizer' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.fees.feeBearer, 'organizer');
});

test('an unknown field is rejected, not quietly dropped', async () => {
  const res = await organizer('PATCH', `/events/${eventId}`, { status: 'published' });
  assert.equal(res.status, 403, 'status must not be settable through the edit endpoint');
  assert.deepEqual(res.body.meta.deniedFields, ['status']);
});

// ── BRD §16 / §21 — review and terms ────────────────────────────────────────

test('submitting without accepting the terms is refused', async () => {
  const seen = await organizer('GET', `/events/${eventId}`);
  assert.equal(seen.body.data.review.termsAccepted, false);

  const res = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'TERMS_NOT_ACCEPTED');
  assert.equal(res.body.meta.version, 1);
});

test('REGRESSION: an accepted draft reads as accepted BEFORE it is submitted', async () => {
  // The dashboard shows Submit only when `review.termsAccepted` is true. That
  // flag came from a column only `submit` wrote, so accepting changed nothing
  // the page could see and Submit stayed locked behind itself.
  const accept = await organizer('POST', `/events/${eventId}/accept-terms`);
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  assert.equal(accept.body.data.version, 1);
  assert.equal(accept.body.data.event.review.termsAccepted, true, 'the answer must carry the updated event');
  assert.equal(accept.body.data.event.status, 'draft', 'accepting is not submitting');

  const seen = await organizer('GET', `/events/${eventId}`);
  assert.equal(seen.body.data.review.termsAccepted, true, 'a reload must show the acceptance');

  const { data: row } = await supabase
    .from('events').select('status, terms_accepted_id').eq('id', eventId).single();
  assert.equal(row.terms_accepted_id, accept.body.data.termsId);
  assert.equal(row.status, 'draft');

  const { data: ledger } = await supabase
    .from('terms_acceptances').select('id').eq('event_id', eventId).eq('terms_id', accept.body.data.termsId);
  assert.equal(ledger.length, 1, 'the acceptance itself is still recorded');

  // A double click lands on the same record.
  const again = await organizer('POST', `/events/${eventId}/accept-terms`);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  const { data: ledgerAfter } = await supabase
    .from('terms_acceptances').select('id').eq('event_id', eventId).eq('terms_id', accept.body.data.termsId);
  assert.equal(ledgerAfter.length, 1);
});

// ── The content rule (owner, 2026-12-04) ───────────────────────────────────
// No events built around alcohol, gambling, adult content or drugs. The
// organizer answers before anything goes live; a "yes" is refused and never
// stored.

test('content rule: submitting before the content question is answered is refused', async () => {
  const res = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(res.status, 403, JSON.stringify(res.body));
  assert.equal(res.body.error, 'CONTENT_NOT_DECLARED');

  const preview = await organizer('GET', `/events/${eventId}/submission-preview`);
  assert.equal(preview.body.data.content.declared, false);
  assert.ok(preview.body.data.blockers.some((b) => b.code === 'CONTENT_NOT_DECLARED'));
});

test('content rule: a "yes" is refused and not stored; a missing answer is a 400', async () => {
  const yes = await organizer('POST', `/events/${eventId}/content-declaration`, { ...CLEAN, alcohol: true });
  assert.equal(yes.status, 422, JSON.stringify(yes.body));
  assert.equal(yes.body.error, 'CONTENT_NOT_ALLOWED');
  assert.deepEqual(yes.body.meta.categories, ['alcohol']);

  const partial = await organizer('POST', `/events/${eventId}/content-declaration`, { alcohol: false });
  assert.equal(partial.status, 400);

  const { data: row } = await supabase.from('events').select('content_declaration').eq('id', eventId).single();
  assert.equal(row.content_declaration, null, 'nothing was recorded');

  // The database refuses a stored yes even from the service role.
  const forced = await supabase.from('events').update({ content_declaration: { ...CLEAN, gambling: true } }).eq('id', eventId);
  assert.ok(forced.error, 'events_content_declaration_clean must refuse it');
});

test('content rule: answering no to all four is recorded and clears the blocker', async () => {
  const res = await organizer('POST', `/events/${eventId}/content-declaration`, CLEAN);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.event.review.contentDeclared, true);

  const { data: row } = await supabase.from('events').select('content_declaration, content_declared_at').eq('id', eventId).single();
  assert.equal(row.content_declaration.alcohol, false);
  assert.ok(row.content_declared_at);
});

test('accepting the terms then submitting moves it to review', async () => {
  const res = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'pending_review');
  assert.equal(res.body.data.review.termsAccepted, true);

  // Past the terms step: there is nothing left to accept.
  const late = await organizer('POST', `/events/${eventId}/accept-terms`);
  assert.equal(late.status, 409, JSON.stringify(late.body));
});

test('editing an event under review withdraws it, and it has to be resubmitted', async () => {
  // BRD §16. Edits used to land on an event in the queue, so the reviewer
  // approved content they had never seen.
  const edit = await organizer('PATCH', `/events/${eventId}`, { description: 'Added after submitting.' });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.data.status, 'draft');
  assert.equal(edit.body.meta.returnedToDraft, true);

  const again = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.data.status, 'pending_review');
});

test('the event is not public until an admin approves it', async () => {
  const { data } = await supabase.from('events').select('status').eq('id', eventId).single();
  assert.equal(data.status, 'pending_review', 'an organizer must not be able to publish');
});

test('an organizer cannot reach the approval queue', async () => {
  const res = await organizer('GET', '/admin/approvals');
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'FORBIDDEN');
});

test('only admins can take an event down, suspend it, or decide its reports', async () => {
  // The content rule's moderation (2026-12-04): every one of these is behind
  // routes/admin/index.js (requireAuth + requireRole('admin')).
  const reason = { reason: 'A rival organizer trying to take this down.' };
  for (const [method, path, body] of [
    ['POST', `/admin/events/${eventId}/reject`, reason],
    ['POST', `/admin/events/${eventId}/suspend`, reason],
    ['POST', `/admin/content/events/${eventId}/decide`, { decision: 'upheld', action: 'rejected' }],
    ['GET', '/admin/content/queue'],
    ['GET', `/admin/content/events/${eventId}/history`],
  ]) {
    const res = await organizer(method, path, body);
    assert.equal(res.status, 403, `${method} ${path} must be refused to an organizer`);
  }
  const { data } = await supabase.from('events').select('status').eq('id', eventId).single();
  assert.notEqual(data.status, 'suspended');
});

test('rejection requires a reason, and the organizer sees it', async () => {
  const noReason = await admin('POST', `/admin/events/${eventId}/reject`, { reason: 'too short' });
  assert.equal(noReason.status, 400, 'a one-word rejection helps nobody');

  const res = await admin('POST', `/admin/events/${eventId}/reject`, {
    reason: 'The venue address is missing. Please add it and resubmit.',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'rejected');

  const seen = await organizer('GET', `/events/${eventId}`);
  assert.match(seen.body.data.review.rejectionReason, /venue address/i);
});

test('a rejected event can be fixed and resubmitted', async () => {
  // Asserted, not just performed. An earlier version of this test ignored the
  // PATCH result and passed while the edit was silently returning 403 — the
  // camelCase field names matched nothing in the allowlist.
  const fix = await organizer('PATCH', `/events/${eventId}`, {
    venueAddress: '123 Test Street, Toronto',
  });
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  assert.equal(fix.body.data.venue.address, '123 Test Street, Toronto');

  const res = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'pending_review');
  assert.equal(res.body.data.review.rejectionReason, null, 'the old verdict must clear');
});

test('approval publishes it, and a second approval is refused', async () => {
  const res = await admin('POST', `/admin/events/${eventId}/approve`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'published');

  const again = await admin('POST', `/admin/events/${eventId}/approve`);
  assert.equal(again.status, 409, 'two reviewers must not both publish');
});

test('a live event takes a description change at once, and a new date only after review', async () => {
  const note = await organizer('PATCH', `/events/${eventId}`, { description: 'Doors open at 7pm.' });
  assert.equal(note.status, 200, JSON.stringify(note.body));
  assert.equal(note.body.data.status, 'published', 'an operational change keeps it on sale');

  const { data: before } = await supabase.from('events').select('starts_at').eq('id', eventId).single();
  // 2026-11-24 (owner): "edit event details but after review from us". A
  // new date used to be refused; it now waits for an admin.
  const moved = await organizer('PATCH', `/events/${eventId}`, {
    startsAt: new Date(Date.now() + 60 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 60 * 86400e3 + 3600e3).toISOString(),
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.meta.changeRequest.status, 'pending');
  assert.deepEqual(moved.body.meta.changeRequest.changes.map((c) => c.field).sort(), ['endsAt', 'startsAt']);

  const { data } = await supabase.from('events').select('status, starts_at').eq('id', eventId).single();
  assert.equal(data.status, 'published');
  assert.equal(new Date(data.starts_at).getTime(), new Date(before.starts_at).getTime(), 'the date is untouched until approved');

  // Taken back, so the tests below meet the event as it was.
  const back = await organizer('DELETE', `/events/${eventId}/change-request`);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.data.status, 'withdrawn');
});

// ── BRD §17 — who may cancel, and who may suspend ───────────────────────────

test('an admin suspends; the event stays, hidden', async () => {
  const res = await admin('POST', `/admin/events/${eventId}/suspend`, {
    reason: 'Reported for review by the trust team.',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'suspended');

  await admin('POST', `/admin/events/${eventId}/unsuspend`);
});

test('the organizer cannot cancel their own event (BRD §17)', async () => {
  const res = await organizer('POST', `/events/${eventId}/cancel`, {
    reason: 'The venue double-booked us.',
  });
  assert.notEqual(res.status, 200, 'there must be no organizer path to cancellation');

  const viaAdminRoute = await organizer('POST', `/admin/events/${eventId}/cancel`, {
    reason: 'The venue double-booked us.',
  });
  assert.equal(viaAdminRoute.status, 403);

  const { data } = await supabase.from('events').select('status').eq('id', eventId).single();
  assert.equal(data.status, 'published', 'the refused attempts must change nothing');
});

test('an admin cancel needs a real reason', async () => {
  const res = await admin('POST', `/admin/events/${eventId}/cancel`, { reason: 'no' });
  assert.equal(res.status, 400);
});

test('the admin cancels, and nothing is deleted', async () => {
  const res = await admin('POST', `/admin/events/${eventId}/cancel`, {
    reason: 'The venue double-booked the organizer.',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, 'cancelled');
  assert.match(res.body.data.cancelledReason, /double-booked/);

  const { data: trail } = await supabase
    .from('admin_audit').select('action').eq('target_id', eventId).eq('action', 'event.cancelled');
  assert.equal(trail.length, 1, 'a cancellation must be on the audit trail');

  // The record survives — a buyer must still be able to see what they bought.
  const { data } = await supabase.from('events').select('id, status').eq('id', eventId).single();
  assert.equal(data.status, 'cancelled');

  // And scanning stopped.
  const { data: scan } = await supabase
    .from('scanner_access').select('is_locked, locked_reason').eq('event_id', eventId).single();
  assert.equal(scan.is_locked, true);
  assert.equal(scan.locked_reason, 'event_cancelled');
});

test('a cancelled event cannot be edited or revived', async () => {
  const edit = await organizer('PATCH', `/events/${eventId}`, { title: 'Back From The Dead' });
  assert.equal(edit.status, 409);

  const submit = await organizer('POST', `/events/${eventId}/submit`);
  assert.equal(submit.status, 409, 'cancelled is terminal');
});

test('one organizer cannot see another organizer\'s event', async () => {
  const stranger = client();
  const s = await stranger('POST', '/auth/register', {
    email: `stranger-${stamp}@eventsli-test.invalid`, password: PASSWORD, fullName: 'A Stranger',
  });
  cleanup.profiles.push(s.body.data.id);
  await supabase.from('profiles').update({ email_verified_at: new Date().toISOString() }).eq('id', s.body.data.id);
  await stranger('POST', '/auth/login', { email: `stranger-${stamp}@eventsli-test.invalid`, password: PASSWORD });
  const so = await stranger('POST', '/organizer', { displayName: 'Other Co', ...ORG_SETUP, country: 'US' });
  assert.equal(so.status, 201, JSON.stringify(so.body));
  cleanup.organizers.push(so.body.data.id);

  const res = await stranger('GET', `/events/${eventId}`);
  // 404, not 403: a 403 would confirm the id is real and invite enumeration.
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'EVENT_NOT_FOUND');
});
