const { supabase } = require('../config/supabase');
const { fetchAll } = require('../utils/fetchAll');
const {
  EVENT_FEE_COLUMNS, CHARGE_MODEL, feesFromEvent, priceSale,
} = require('../utils/fees');
const { stripeCostModel } = require('./feeService');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THE ORGANIZER'S MONEY GOES (owner, 2026-11-29: "the organizer does not
 * know what Stripe or card fees take and what Eventsli takes").
 *
 * From the orders themselves — every amount below was recorded on the order
 * when it was paid — split into the three hands it went to:
 *
 *   CARD SALES  (channel 'stripe')
 *     buyers paid  ─ refunded to buyers
 *                  ─ card processing   who processed the card took this:
 *                                      DIRECT orders: Stripe, from the
 *                                      organizer's own Stripe balance
 *                                      (stripe_cost_cents, ESTIMATED at the
 *                                      platform's Stripe rate — the exact fee
 *                                      is on their Stripe dashboard);
 *                                      DESTINATION orders (the old model):
 *                                      the payment fee Eventsli kept to pay
 *                                      Stripe (payment_fee_cents)
 *                  ─ Eventsli commission (and its tax), less any part of it
 *                    refunded with a buyer's refund
 *                  = paid out to them by Stripe
 *
 *   OFFLINE AND DOOR SALES  (channel 'manual')
 *     buyers paid them directly — no card, so no processing fee
 *                  ─ Eventsli commission (and its tax), OWED and invoiced
 *                  = theirs to keep
 *
 * Event tax is inside "buyers paid" and inside what they keep: it is theirs to
 * remit, so it is shown beside, never deducted. A payment fee the BUYER paid
 * is shown too: it is why card processing did not come out of the ticket.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ORDER_COLUMNS = 'id, event_id, channel, manual_source, status, currency, quantity, subtotal_cents, discount_cents, '
  + 'event_tax_cents, commission_cents, commission_tax_cents, payment_fee_cents, fee_bearer, buyer_total_cents, '
  + 'organizer_net_cents, stripe_cost_cents, charge_model, refunded_cents, application_fee_refunded_cents';

const n = (v) => Number(v) || 0;

function emptyBucket() {
  return {
    orders: 0, tickets: 0, buyersPaidCents: 0, eventTaxCents: 0, buyerFeeCents: 0, buyerBookingFeeCents: 0,
    refundedCents: 0, processingCents: 0, eventsliCents: 0, keepCents: 0,
  };
}

/**
 * The Eventsli booking fee THE BUYER paid on top (2026-12-05): whatever of
 * their total is neither the tickets, the tax nor a card fee they bore. Zero
 * on every order where the organizer pays the commission — then the total is
 * exactly those three — so no stored flag is needed, and orders from before
 * the choice existed read as zero.
 */
function buyerBookingFeeOf(o) {
  const cardFee = o.channel !== 'manual' && o.fee_bearer === 'buyer' ? n(o.payment_fee_cents) : 0;
  return Math.max(0, n(o.buyer_total_cents) - n(o.subtotal_cents) - n(o.event_tax_cents) - cardFee);
}

/** One paid order, into its bucket. */
function add(bucket, o) {
  const commission = n(o.commission_cents) + n(o.commission_tax_cents);
  bucket.orders += 1;
  bucket.tickets += n(o.quantity);
  bucket.buyersPaidCents += n(o.buyer_total_cents);
  bucket.eventTaxCents += n(o.event_tax_cents);
  bucket.buyerBookingFeeCents += buyerBookingFeeOf(o);

  if (o.channel === 'manual') {
    // No card. The commission is owed on top of what the buyer paid them.
    bucket.eventsliCents += commission;
    bucket.keepCents += n(o.buyer_total_cents) - commission;
    return;
  }

  const direct = o.charge_model === CHARGE_MODEL.DIRECT;
  const refunded = n(o.refunded_cents);
  const feeBack = n(o.application_fee_refunded_cents);
  // A payment fee only reaches the buyer's total when the buyer bears it.
  if (o.fee_bearer === 'buyer') bucket.buyerFeeCents += n(o.payment_fee_cents);
  const processing = direct ? n(o.stripe_cost_cents) : n(o.payment_fee_cents);
  const eventsli = commission - feeBack;
  bucket.refundedCents += refunded;
  bucket.processingCents += processing;
  bucket.eventsliCents += eventsli;
  bucket.keepCents += n(o.buyer_total_cents) - refunded - processing - eventsli;
}

function totals(card, offline) {
  return {
    buyersPaidCents: card.buyersPaidCents + offline.buyersPaidCents,
    refundedCents: card.refundedCents,
    processingCents: card.processingCents,
    eventsliCents: card.eventsliCents + offline.eventsliCents,
    keepCents: card.keepCents + offline.keepCents,
    eventTaxCents: card.eventTaxCents + offline.eventTaxCents,
    buyerFeeCents: card.buyerFeeCents,
    buyerBookingFeeCents: card.buyerBookingFeeCents + offline.buyerBookingFeeCents,
  };
}

async function paidOrders(filter) {
  return fetchAll(({ from, to }, first) => filter(
    supabase.from('orders').select(ORDER_COLUMNS, first ? { count: 'exact' } : undefined).eq('status', 'paid'),
  ).order('id').range(from, to), { what: 'orders' });
}

/**
 * On one ticket at each price: what the buyer pays, what card processing
 * takes, what Eventsli takes, and what reaches the organizer — by card and
 * when paid offline. The same `priceSale` the checkout charges with.
 */
async function examples(event, prices) {
  const stripe = await stripeCostModel();
  const card = feesFromEvent(event, { channel: 'card' });
  const offline = feesFromEvent(event, { channel: 'offline' });
  return prices.map((priceCents) => {
    const c = priceSale({ fees: card, subtotalCents: priceCents, paidTickets: priceCents > 0 ? 1 : 0, stripe, chargeModel: CHARGE_MODEL.DIRECT });
    const o = priceSale({ fees: offline, subtotalCents: priceCents, paidTickets: priceCents > 0 ? 1 : 0 });
    return {
      priceCents,
      card: {
        buyerPaysCents: c.buyerTotalCents,
        eventTaxCents: c.eventTaxCents,
        buyerFeeCents: c.feeBearer === 'buyer' ? c.paymentFeeCents : 0,
        processingCents: c.stripeCostCents,
        eventsliCents: c.commissionCents + c.commissionTaxCents,
        youGetCents: c.organizerNetCents,
      },
      offline: {
        buyerPaysCents: o.buyerTotalCents,
        eventsliCents: o.commissionCents + o.commissionTaxCents,
        youGetCents: o.buyerTotalCents - o.commissionCents - o.commissionTaxCents,
      },
    };
  });
}

function ratesOf(event, stripe) {
  return {
    commissionPct: n(event.commission_pct),
    commissionFixedCents: n(event.commission_fixed_cents),
    commissionTaxPct: n(event.commission_tax_pct),
    eventTaxPct: n(event.event_tax_pct),
    feeBearer: event.fee_bearer === 'organizer' ? 'organizer' : 'buyer',
    commissionBearer: event.commission_bearer === 'buyer' ? 'buyer' : 'organizer',
    stripePct: n(stripe.pct),
    stripeFixedCents: n(stripe.fixedCents),
  };
}

/** One event: what came in, who took what, what is theirs. */
async function forEvent(eventId) {
  const { data: event, error } = await supabase.from('events')
    .select(`id, title, currency, organizer_id, accepts_stripe, accepts_manual, ${EVENT_FEE_COLUMNS}`)
    .eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!event) throw Object.assign(new Error('That event does not exist.'), { code: 'EVENT_NOT_FOUND' });

  const [orders, tiers, stripe, owed] = await Promise.all([
    paidOrders((q) => q.eq('event_id', eventId)),
    supabase.from('ticket_tiers').select('price_cents').eq('event_id', eventId),
    stripeCostModel(),
    supabase.rpc('manual_commission_owed', { p_event_id: eventId, p_currency: event.currency }),
  ]);

  const card = emptyBucket();
  const offline = emptyBucket();
  for (const o of orders) add(o.channel === 'manual' ? offline : card, o);

  // The event's own prices, a few of them; round ones when it has none yet.
  const own = [...new Set((tiers.data || []).map((t) => n(t.price_cents)).filter((c) => c > 0))].sort((a, b) => a - b);
  const prices = own.length ? own.slice(0, 4) : [2500, 5000, 10000];

  return {
    event: { id: event.id, title: event.title, currency: event.currency },
    currency: event.currency,
    rates: ratesOf(event, stripe),
    channels: { card: event.accepts_stripe !== false, offline: event.accepts_manual === true },
    card,
    offline: { ...offline, owedCents: Math.max(0, n(owed.data)) },
    totals: totals(card, offline),
    examples: await examples(event, prices),
  };
}

/** Every event of an organizer: per currency, and per event. */
async function forOrganizer(organizerId) {
  const [{ data: events, error }, orders] = await Promise.all([
    supabase.from('events').select('id, title, currency, starts_at, status').eq('organizer_id', organizerId),
    paidOrders((q) => q.eq('organizer_id', organizerId)),
  ]);
  if (error) throw new Error(error.message);
  const byEvent = new Map();
  for (const o of orders) {
    const e = byEvent.get(o.event_id) || { card: emptyBucket(), offline: emptyBucket(), currency: o.currency };
    add(o.channel === 'manual' ? e.offline : e.card, o);
    byEvent.set(o.event_id, e);
  }

  const byCurrency = {};
  const rows = [];
  for (const ev of events || []) {
    const e = byEvent.get(ev.id);
    if (!e) continue;
    const t = totals(e.card, e.offline);
    rows.push({ id: ev.id, title: ev.title, startsAt: ev.starts_at, status: ev.status, currency: e.currency, orders: e.card.orders + e.offline.orders, ...t });
    const c = byCurrency[e.currency] || (byCurrency[e.currency] = { card: emptyBucket(), offline: emptyBucket() });
    for (const k of Object.keys(c.card)) { c.card[k] += e.card[k]; c.offline[k] += e.offline[k]; }
  }
  const currencies = Object.fromEntries(Object.entries(byCurrency).map(([cur, c]) => [cur, { ...c, totals: totals(c.card, c.offline) }]));
  rows.sort((a, b) => b.buyersPaidCents - a.buyersPaidCents);
  return { currencies, events: rows };
}

module.exports = { forEvent, forOrganizer, add, emptyBucket, totals };
