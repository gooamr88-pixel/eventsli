// QA: one real Stripe TEST payment for a mixed booking — 2 places at an open
// table + 1 numbered seat — then the order, payment, stock and tickets checked.
// Local only: the API on :5001, the site on :3001, Stripe in TEST mode.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { launch } from './cdp.mjs';

const require = createRequire('D:/Projects/eventsli/backend/package.json');
require('dotenv').config({ path: 'D:/Projects/eventsli/backend/.env' });
const { Client } = require('pg');
const Stripe = require('stripe');

if (!String(process.env.STRIPE_SECRET_KEY).startsWith('sk_test_')) throw new Error('refusing: not a Stripe TEST key');
const OUT = 'D:/Projects/eventsli/docs/qa/open-seating';
const qa = JSON.parse(fs.readFileSync('D:/Projects/eventsli/backend/scripts/qa-open-seating.local', 'utf8'));
const API = 'http://localhost:5001/api/v1';
const SITE = 'http://localhost:3001';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, path, body, headers = {}) => {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', origin: SITE, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const db = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
await db.connect();
const page = await launch({ port: 9337 });
try {
  // ── The booking ──
  const map = (await api('GET', `/public/events/${qa.slug}/seat-map`)).body.data;
  const t9 = map.tables.find((t) => t.label === 'Premium Table 9');
  const t10 = map.tables.find((t) => t.label === '10');
  const seat1 = map.seats.find((s) => s.tableId === t10.id && String(s.number) === '1');
  const leftBefore = t9.placesLeft;
  const hold = await api('POST', `/public/events/${qa.slug}/hold`, { tables: [{ tableId: t9.id, quantity: 2 }], seatIds: [seat1.id] });
  check('hold: 2 places + seat 1 in one reservation', hold.status === 201 && hold.body.data.seatCount === 3, `${hold.status} ${hold.body?.data?.seatCount ?? hold.body?.message}`);
  const { reservationId, reservationToken } = hold.body.data;
  const auth = { 'x-access-token': reservationToken };

  const quote = (await api('GET', `/public/reservations/${reservationId}/quote`, null, auth)).body.data;
  const names = [['Azeez', 'Alrifaie'], ['Lina', 'Alrifaie'], ['Omar', 'Saleh']];
  const holders = (quote.holders?.slots || []).map((s, i) => ({ key: s.key, firstName: names[i][0], lastName: names[i][1] }));
  check('quote: the open table named, never a seat', quote.tickets.some((l) => l.name === 'Premium · Table Premium Table 9' && l.quantity === 2)
    && (quote.holders?.slots || []).filter((s) => /Premium Table 9/.test(s.place || '')).every((s) => !/Seat/.test(s.place)),
  JSON.stringify(quote.tickets.map((l) => [l.name, l.quantity])));

  const co = await api('POST', `/public/reservations/${reservationId}/checkout`, {
    name: 'Azeez Alrifaie', email: 'qa-buyer@eventsli-test.invalid', acceptTerms: true,
    signature: { method: 'typed', name: 'Azeez Alrifaie' }, holders,
  }, auth);
  check('checkout: a Stripe test session', co.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(co.body?.data?.checkoutUrl || ''), `${co.status} ${co.body?.message || ''}`);
  const sessionId = co.body.data.sessionId;
  fs.writeFileSync(process.env.QA_STRIPE_URL_FILE || 'stripe-session-url.local', co.body.data.checkoutUrl);
  if (process.env.QA_PROBE) throw new Error('probe: stopping after creating the session');

  // ── Pay on Stripe's TEST page with Stripe's published test card ──
  await page.viewport(1280, 900);
  await page.goto(co.body.data.checkoutUrl, { wait: 'body' });
  await sleep(5000);
  // Stripe's form sits in a cross-origin frame: real clicks and keystrokes
  // at its fields (layout read from a screenshot of this TEST page).
  const at = async (x, y) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(500);
  };
  const typeAt = async (x, y, text) => { await at(x, y); await page.send('Input.insertText', { text }); await sleep(400); };
  await page.shot(`${OUT}/12a-stripe-sandbox-summary.png`);
  const summary = await page.text();
  check('Stripe page: the event and 3 admissions', /Sahara Night \(QA\)/.test(summary) && /3 admissions/.test(summary), (summary.match(/\$[\d,.]+/) || [''])[0]);
  await at(742, 319);                       // Card
  await sleep(2500);
  await typeAt(850, 383, '4242424242424242'); // Stripe's published test Visa
  await typeAt(820, 422, '1234');
  await typeAt(990, 422, '123');
  await typeAt(910, 489, 'Azeez Alrifaie');
  await sleep(800);
  await page.shot(`${OUT}/12-stripe-test-checkout.png`);
  await at(910, 804);                       // Pay
  await page.waitFor(`location.href.startsWith(${JSON.stringify(`${SITE}/checkout/success`)})`, 120000);
  await sleep(6000);
  await page.shot(`${OUT}/13-success-page.png`, { full: true });

  // ── The order, the payment, the stock, the tickets ──
  let order = null;
  for (let i = 0; i < 20 && !order; i += 1) {
    order = (await db.query(`select * from orders where reservation_id = $1`, [reservationId])).rows[0];
    if (!order) await sleep(1500);
  }
  check('order recorded as paid, card, direct charge', order?.status === 'paid' && order?.channel === 'stripe' && order?.charge_model === 'direct', JSON.stringify(order && { status: order.status, channel: order.channel, charge_model: order.charge_model }));
  check('order: 3 tickets, subtotal 2 × $300 + $150', Number(order?.quantity) === 3 && Number(order?.subtotal_cents) === 75000, JSON.stringify(order && { quantity: order.quantity, subtotal: order.subtotal_cents }));
  check('order: Eventsli 1.5% = $11.25', Number(order?.commission_cents) === 1125, String(order?.commission_cents));

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] }, { stripeAccount: order.stripe_account_id });
  const pi = session.payment_intent;
  check('Stripe: payment succeeded for the order total', pi?.status === 'succeeded' && pi.amount === Number(order.buyer_total_cents), `${pi?.status} ${pi?.amount} vs ${order.buyer_total_cents}`);
  check('Stripe: Eventsli\'s fee is the commission', pi?.application_fee_amount === Number(order.commission_cents) + Number(order.commission_tax_cents), String(pi?.application_fee_amount));

  const tix = (await db.query(`select seat_id, table_id, place_seat_id, issued_table_label, issued_seat_number, attendee_name, status from tickets where order_id = $1 order by place_seat_id nulls last`, [order.id])).rows;
  const atOpen = tix.filter((t) => t.table_id === t9.id && t.seat_id === null && t.place_seat_id);
  check('tickets: 2 at the open table with no seat, 1 numbered', tix.length === 3 && atOpen.length === 2 && atOpen.every((t) => t.issued_seat_number === null) && tix.some((t) => t.seat_id === seat1.id), JSON.stringify(tix.map((t) => [t.issued_table_label, t.issued_seat_number, t.attendee_name])));
  check('tickets carry the holders\' names', tix.map((t) => t.attendee_name).filter(Boolean).length === 3);

  const sold = (await db.query(`select status from seats where id = any($1)`, [[...atOpen.map((t) => t.place_seat_id), seat1.id]])).rows;
  check('stock: the 3 seats are sold', sold.length === 3 && sold.every((s) => s.status === 'sold'));
  const after = (await api('GET', `/public/events/${qa.slug}/seat-map`)).body.data;
  const t9After = after.tables.find((t) => t.id === t9.id);
  check('map: 2 fewer places at the open table', t9After.placesLeft === leftBefore - 2, `${leftBefore} → ${t9After.placesLeft}`);
  check('map: seat 1 at table 10 now taken', after.seats.find((s) => s.id === seat1.id)?.available === false);

  const ticketsSvc = require('D:/Projects/eventsli/backend/services/ticketService');
  const shown = await ticketsSvc.forOrder(order.id);
  check('buyer\'s tickets: "Premium Table 9" without a seat, and table 10 seat 1', shown.filter((t) => t.table === 'Premium Table 9' && t.seat === null).length === 2 && shown.some((t) => t.seat),
    JSON.stringify(shown.map((t) => [t.table, t.seat])));
  check('no seat number anywhere in the open-table tickets', !JSON.stringify(shown.filter((t) => t.table === 'Premium Table 9')).match(/"seat":\s*"[^"]/));
  fs.writeFileSync(`${OUT}/stripe-mixed-order.json`, JSON.stringify({ reservationId, orderId: order.id, sessionId, paymentIntent: pi?.id, buyerTotalCents: Number(order.buyer_total_cents), commissionCents: Number(order.commission_cents), stripeCostCents: Number(order.stripe_cost_cents), tickets: tix.map((t) => ({ table: t.issued_table_label, seat: t.issued_seat_number, holder: t.attendee_name })) }, null, 2));
} catch (err) {
  check('run finished', false, err.message);
  console.log(`PAGE LOGS: ${page.logs.slice(0, 6).join(' ;; ')}`);
  try { await page.shot(`${OUT}/zz-stripe-failure.png`); } catch { /* ignore */ }
} finally {
  fs.writeFileSync(`${OUT}/stripe-results.json`, JSON.stringify(results, null, 2));
  await page.close();
  await db.end();
  process.exit(0);
}
