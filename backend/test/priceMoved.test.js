/**
 * The checkout refuses to open Stripe at a total the buyer never saw
 * (2026-12-05): who pays the card fee can change on a live event, and a page
 * loaded before the switch still shows the old total.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'http://127.0.0.1:1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-placeholder';

const { priceMoved } = require('../services/pricingService');
const { ERROR_STATUS } = require('../utils/responseEnvelope');

const quote = { buyerTotalCents: 15479 };

test('the total shown is still the price: carry on', () => {
  assert.equal(priceMoved(15479, quote), false);
});

test('the organizer took over the card fee since: refused, the buyer sees $150 first', () => {
  assert.equal(priceMoved(15479, { buyerTotalCents: 15000 }), true);
});

test('the other way, a fee added since, is refused too', () => {
  assert.equal(priceMoved(15000, quote), true);
});

test('an older page or app that sends no total pays the current quote, as before', () => {
  assert.equal(priceMoved(undefined, quote), false);
  assert.equal(priceMoved(null, quote), false);
});

test('PRICE_CHANGED is a known code, answered 409', () => {
  assert.equal(ERROR_STATUS.PRICE_CHANGED, 409);
});
