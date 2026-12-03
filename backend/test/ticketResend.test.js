const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resendDecision, maskEmail } = require('../utils/ticketResend');

/**
 * The app's Resend page (2026-12-03): whose order may be emailed again, and
 * the organizer's per-event switch (events.allow_ticket_resend).
 */
const paid = (over = {}) => ({
  status: 'paid', user_id: 'user-1', guest_email: 'Buyer@Example.com', events: { allow_ticket_resend: true }, ...over,
});
const owner = { id: 'user-1', email: 'buyer@example.com' };

test('the account that bought it may have it resent', () => {
  assert.deepEqual(resendDecision(paid(), owner), { ok: true });
});

test('a guest purchase: a signed-in account on the same address may, whatever the case', () => {
  assert.equal(resendDecision(paid({ user_id: null }), { id: 'user-9', email: ' BUYER@example.com ' }).ok, true);
});

test("someone else's order reads as not found — never as a refusal that confirms it exists", () => {
  const r = resendDecision(paid(), { id: 'user-2', email: 'other@example.com' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 404);
  assert.equal(r.error, 'NOT_FOUND');
});

test('THE ORGANIZER SWITCH: an event that turned resends off is refused, with a reason', () => {
  const r = resendDecision(paid({ events: { allow_ticket_resend: false } }), owner);
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.equal(r.error, 'RESEND_DISABLED');
  assert.match(r.message, /organizer/i);
});

test('an event from before the column (no value) is allowed, as the column defaults to true', () => {
  assert.equal(resendDecision(paid({ events: {} }), owner).ok, true);
  assert.equal(resendDecision(paid({ events: null }), owner).ok, true);
});

test('an unpaid order has nothing to send', () => {
  assert.equal(resendDecision(paid({ status: 'pending' }), owner).error, 'ORDER_NOT_PAID');
});

test('an order with no email to send to says so', () => {
  assert.equal(resendDecision(paid({ guest_email: null }), owner).error, 'NO_EMAIL');
});

test('missing data fails closed', () => {
  assert.equal(resendDecision(null, owner).status, 404);
  assert.equal(resendDecision(paid(), null).status, 404);
});

test('the address is shown masked: recognisable, not readable', () => {
  assert.equal(maskEmail('fadiauchi@gmail.com'), 'fa••••••@gmail.com');
  assert.equal(maskEmail('jo@x.com'), 'jo••@x.com');
  assert.equal(maskEmail('a@x.com'), 'a••@x.com');
  assert.equal(maskEmail(''), null);
  assert.equal(maskEmail('not-an-email'), null);
});
