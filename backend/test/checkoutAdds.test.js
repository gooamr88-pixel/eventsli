/**
 * What the checkout ADDS on top of the ticket prices (owner, 2026-12-05).
 *
 * The public event's `payments.cardFee` and `payments.tax` drive the buyer's
 * "before …" line under a running total. Saying "before booking fees" on an
 * event whose organizer pays the card fee told the buyer a fee was coming
 * that never came. Eventsli's commission is never the buyer's, so it is never
 * one of these.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-placeholder';

const discovery = require('../controllers/discoveryController');

const base = {
  id: 'e1', slug: 'gala', title: 'Gala', city: 'Houston',
  starts_at: '2027-03-01T02:00:00Z', ends_at: '2027-03-01T07:00:00Z',
  accepts_stripe: true, accepts_manual: false, fee_bearer: 'buyer', event_tax_pct: 0,
};

test('buyers paying the card fee: the checkout adds it', () => {
  assert.deepEqual(discovery.shape(base).payments, { card: true, manual: false, cardFee: true, bookingFee: false, tax: false });
});

test('the organizer paying the card fee: the checkout adds nothing for it', () => {
  assert.equal(discovery.shape({ ...base, fee_bearer: 'organizer' }).payments.cardFee, false);
});

test('no card payments: no card fee, whoever was set to pay it', () => {
  assert.equal(discovery.shape({ ...base, accepts_stripe: false, accepts_manual: true }).payments.cardFee, false);
});

test('an event tax is added at the checkout; none is not', () => {
  assert.equal(discovery.shape({ ...base, event_tax_pct: '13.00' }).payments.tax, true);
  assert.equal(discovery.shape({ ...base, event_tax_pct: '0.00' }).payments.tax, false);
});

test('buyers paying the Eventsli booking fee: the checkout adds it, apart from the card fee (2026-12-05)', () => {
  assert.equal(discovery.shape({ ...base, commission_bearer: 'buyer' }).payments.bookingFee, true);
  assert.equal(discovery.shape({ ...base, commission_bearer: 'organizer' }).payments.bookingFee, false);
  assert.equal(discovery.shape(base).payments.bookingFee, false, 'the organizer pays it unless they choose otherwise');
});
