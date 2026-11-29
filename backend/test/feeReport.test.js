const { test } = require('node:test');
const assert = require('node:assert/strict');

require('./helpers/testEnv');
const { add, emptyBucket, totals } = require('../services/feeReportService');
const { feesFromEvent, priceSale, CHARGE_MODEL } = require('../utils/fees');

/**
 * Fees & payouts (2026-11-29): every paid order splits into card processing,
 * Eventsli and the organizer, and the three always add back up to what the
 * buyer paid (less refunds).
 */
const event = {
  commission_pct: 1.5, commission_fixed_cents: 0, commission_tax_pct: 0, event_tax_pct: 0,
  payment_fee_mode: 'auto', payment_fee_pct: 2.9, payment_fee_fixed_cents: 30, fee_bearer: 'organizer',
};
const stripe = { pct: 2.9, fixedCents: 30 };

/** An order row as the checkout would have stored it. */
function cardOrder(priceCents, { feeBearer = 'organizer', refunded = 0, feeBack = 0 } = {}) {
  const b = priceSale({
    fees: feesFromEvent({ ...event, fee_bearer: feeBearer }, { channel: 'card' }),
    subtotalCents: priceCents, paidTickets: 1, stripe, chargeModel: CHARGE_MODEL.DIRECT,
  });
  return {
    channel: 'stripe', charge_model: 'direct', quantity: 1, fee_bearer: feeBearer,
    buyer_total_cents: b.buyerTotalCents, event_tax_cents: b.eventTaxCents, payment_fee_cents: b.paymentFeeCents,
    commission_cents: b.commissionCents, commission_tax_cents: b.commissionTaxCents,
    stripe_cost_cents: b.stripeCostCents, organizer_net_cents: b.organizerNetCents,
    refunded_cents: refunded, application_fee_refunded_cents: feeBack,
  };
}

test('a $100 card sale, organizer bears the card fee: Stripe ~$3.20, Eventsli $1.50, organizer the rest', () => {
  const card = emptyBucket();
  const o = cardOrder(10000);
  add(card, o);
  assert.equal(card.buyersPaidCents, 10000);
  assert.equal(card.processingCents, 320);   // 2.9% of 100 + 0.30
  assert.equal(card.eventsliCents, 150);     // 1.5%
  assert.equal(card.keepCents, 9530);
  assert.equal(card.keepCents, o.organizer_net_cents, 'matches what Stripe pays out');
  assert.equal(card.buyerFeeCents, 0);
});

test('buyer bears the card fee: it is added to their total and covers Stripe', () => {
  const card = emptyBucket();
  const o = cardOrder(10000, { feeBearer: 'buyer' });
  add(card, o);
  assert.ok(card.buyerFeeCents > 0);
  assert.equal(card.buyersPaidCents, 10000 + card.buyerFeeCents);
  // The fee recovers Stripe's cost on the full total, so the organizer keeps the price less commission.
  assert.equal(card.keepCents, 10000 - 150);
  assert.equal(card.keepCents, o.organizer_net_cents);
});

test('a refund comes off what the organizer keeps; the Eventsli part refunded comes back', () => {
  const card = emptyBucket();
  add(card, cardOrder(10000, { refunded: 10000, feeBack: 150 }));
  assert.equal(card.refundedCents, 10000);
  assert.equal(card.eventsliCents, 0);
  assert.equal(card.processingCents, 320, 'Stripe keeps its fee on a refunded payment');
  assert.equal(card.keepCents, -320);
});

test('an old destination-model order: the payment fee was what paid Stripe', () => {
  const card = emptyBucket();
  add(card, {
    channel: 'stripe', charge_model: 'destination', quantity: 2, fee_bearer: 'buyer',
    buyer_total_cents: 10350, event_tax_cents: 0, payment_fee_cents: 350, commission_cents: 150, commission_tax_cents: 0,
    stripe_cost_cents: 330, organizer_net_cents: 9850,
  });
  assert.equal(card.processingCents, 350);
  assert.equal(card.eventsliCents, 150);
  assert.equal(card.keepCents, 9850);
});

test('offline and door sales: no card fee; Eventsli commission owed; the rest kept', () => {
  const offline = emptyBucket();
  // Offline (Zelle): organizer_net is already net of commission; door: it is the full total.
  add(offline, { channel: 'manual', manual_source: 'online', quantity: 1, buyer_total_cents: 125000, commission_cents: 1875, commission_tax_cents: 0, organizer_net_cents: 123125 });
  add(offline, { channel: 'manual', manual_source: 'door', quantity: 1, buyer_total_cents: 5000, commission_cents: 75, commission_tax_cents: 0, organizer_net_cents: 5000 });
  assert.equal(offline.processingCents, 0);
  assert.equal(offline.eventsliCents, 1950);
  assert.equal(offline.keepCents, 130000 - 1950, 'commission counted once for both kinds');
});

test('totals add back up: kept + card processing + Eventsli + refunded = what buyers paid', () => {
  const card = emptyBucket();
  const offline = emptyBucket();
  for (const p of [2500, 5000, 12500]) add(card, cardOrder(p));
  add(card, cardOrder(7500, { refunded: 2000, feeBack: 30 }));
  add(offline, { channel: 'manual', manual_source: 'online', quantity: 1, buyer_total_cents: 20000, commission_cents: 300, commission_tax_cents: 0 });
  const t = totals(card, offline);
  assert.equal(t.keepCents + t.processingCents + t.eventsliCents + t.refundedCents, t.buyersPaidCents);
});
