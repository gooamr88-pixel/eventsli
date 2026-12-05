/**
 * WHO PAYS THE EVENTSLI BOOKING FEE (owner, 2026-12-05).
 *
 * The organizer chooses, apart from the card fee, whether Eventsli's
 * commission comes out of their ticket price (the default) or is added to the
 * buyer's total as its own "Booking fee" line. Priced on the owner's own
 * example: a $150 VIP ticket, 1% commission, Stripe at 2.9% + $0.30.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-placeholder';

const { feesFromEvent, priceSale, CHARGE_MODEL } = require('../utils/fees');
const { publicBreakdown } = require('../services/pricingService');

const STRIPE = { pct: 2.9, fixedCents: 30 };
const event = (over = {}) => ({
  commission_pct: 1, commission_fixed_cents: 0, commission_tax_pct: 0, event_tax_pct: 0,
  payment_fee_mode: 'auto', payment_fee_pct: 0, payment_fee_fixed_cents: 0,
  fee_bearer: 'buyer', commission_bearer: 'organizer', ...over,
});
const card = (over, subtotalCents = 15000) => priceSale({
  fees: feesFromEvent(event(over), { channel: 'card' }),
  subtotalCents, paidTickets: subtotalCents > 0 ? 1 : 0, stripe: STRIPE, chargeModel: CHARGE_MODEL.DIRECT,
});

test('the default is unchanged: the organizer pays the commission, the buyer never sees it', () => {
  const b = card({});
  assert.equal(b.bookingFeeCents, 0);
  assert.equal(b.commissionCents, 150);
  assert.equal(b.buyerTotalCents, 15479, '$150 + the $4.79 card fee, as on the live checkout');
});

test('buyers pay both: $150 + $1.50 booking fee + $4.83 card fee = $156.33, and the organizer nets the full $150', () => {
  const b = card({ commission_bearer: 'buyer' });
  assert.equal(b.bookingFeeCents, 150);
  assert.equal(b.paymentFeeCents, 483, 'Stripe takes its percentage of the booking fee too');
  assert.equal(b.buyerTotalCents, 15633);
  assert.equal(b.stripeCostCents, 483, 'the card fee covers Stripe exactly');
  assert.equal(b.applicationFeeCents, 150, 'Eventsli collects the same commission either way');
  assert.equal(b.organizerNetCents, 15000);
});

test('buyers pay the booking fee, the organizer the card fee', () => {
  const b = card({ commission_bearer: 'buyer', fee_bearer: 'organizer' });
  assert.equal(b.buyerTotalCents, 15150);
  assert.equal(b.paymentFeeCents, 0);
  assert.equal(b.organizerNetCents, 15150 - 150 - b.stripeCostCents, 'the organizer bears Stripe only');
});

test('the tax on the commission is part of the booking fee the buyer pays', () => {
  const b = card({ commission_bearer: 'buyer', commission_tax_pct: 10 });
  assert.equal(b.commissionTaxCents, 15);
  assert.equal(b.bookingFeeCents, 165);
  assert.equal(b.organizerNetCents, 15000);
});

test('free tickets carry no booking fee', () => {
  const b = card({ commission_bearer: 'buyer' }, 0);
  assert.equal(b.bookingFeeCents, 0);
  assert.equal(b.buyerTotalCents, 0);
});

test('paying the organizer directly: the buyer pays the booking fee to them, and they owe it on', () => {
  const b = priceSale({
    fees: feesFromEvent(event({ commission_bearer: 'buyer' }), { channel: 'offline' }),
    subtotalCents: 15000, paidTickets: 1,
  });
  assert.equal(b.buyerTotalCents, 15150);
  assert.equal(b.paymentFeeCents, 0, 'no card, no card fee');
  assert.equal(b.organizerNetCents, 15000);
});

test('at the door the commission is always the organizer\'s: they set that price themselves', () => {
  const fees = feesFromEvent(event({ commission_bearer: 'buyer' }), { channel: 'door' });
  assert.equal(fees.commissionBearer, 'organizer');
  const b = priceSale({ fees, subtotalCents: 15000, paidTickets: 1 });
  assert.equal(b.buyerTotalCents, 15000);
});

const quoteOf = (breakdown) => ({
  breakdown, ticketSubtotalCents: breakdown.subtotalCents, addons: [], admits: 1,
  paymentFeeBasis: { mode: 'auto', pct: 2.9, fixedCents: 30 },
  reservation: { created_at: '2026-12-05T10:00:00Z', expires_at: '2026-12-05T10:35:00Z' },
  event: { currency: 'USD', slug: 'adel', title: 'Adel OglA', organizers: null },
});

test('the checkout lists the booking fee and the card fee as separate lines', () => {
  const lines = publicBreakdown(quoteOf(card({ commission_bearer: 'buyer' }))).lines;
  assert.deepEqual(lines.map((l) => [l.label, l.amountCents]), [
    ['Tickets', 15000], ['Booking fee', 150], ['Card processing fee', 483],
  ]);
});

test('a fee the organizer pays does not appear at all', () => {
  const both = publicBreakdown(quoteOf(card({ fee_bearer: 'organizer' }))).lines;
  assert.deepEqual(both.map((l) => l.label), ['Tickets']);
  const cardOnly = publicBreakdown(quoteOf(card({}))).lines;
  assert.equal(cardOnly.some((l) => l.label === 'Booking fee'), false);
});
