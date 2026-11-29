const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

require('../helpers/testEnv');
const { supabase } = require('../../config/supabase');
const app = require('../../app');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ADMIN SEES EVERY PAYMENT TAKEN OUTSIDE STRIPE (2026-11-29).
 *
 * Owner: an organizer sold tables by Zelle and "we do not have any commission
 * on him or any logs in admin dashboard". A Houston organizer (USD) takes a
 * Zelle payment and marks it paid; the admin must then see, without asking
 * the organizer: the payment, who confirmed it, the commission it owes, its
 * history — and the commission must be on the overview and ready to invoice.
 * ─────────────────────────────────────────────────────────────────────────────
 */
let server; let baseUrl;
const stamp = Date.now();
const PASSWORD = 'a-perfectly-long-passphrase';
const cleanup = { profiles: [], organizers: [], events: [] };
const ids = {};
let settingBefore;

function client() {
  let cookie = null;
  return async function call(method, path, body, headers = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

async function signUp(call, label, role) {
  const email = `admin-offline-${label}-${stamp}@eventsli-test.invalid`;
  const reg = await call('POST', '/auth/register', { email, password: PASSWORD, fullName: `Offline ${label}` });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  cleanup.profiles.push(reg.body.data.id);
  await supabase.from('profiles')
    .update({ email_verified_at: new Date().toISOString(), ...(role ? { role } : {}) })
    .eq('id', reg.body.data.id);
  await call('POST', '/auth/login', { email, password: PASSWORD });
  return { id: reg.body.data.id, email };
}

before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const { data: s } = await supabase.from('platform_settings').select('value').eq('key', 'offline_checkout').maybeSingle();
  settingBefore = s?.value || null;
  await supabase.from('platform_settings').upsert({
    key: 'offline_checkout', value: { enabled: true, payment_hours: 48, min_hours_before_event: 2 },
  }, { onConflict: 'key' });

  ids.org = client();
  ids.orgUser = await signUp(ids.org, 'org');
  const org = await ids.org('POST', '/organizer', {
    displayName: `Houston Nights ${stamp}`, legalName: 'Houston Nights LLC', acceptPolicies: true, country: 'US',
    description: 'Runs the events the admin offline payments integration suite creates and deletes.',
  });
  assert.equal(org.status, 201, JSON.stringify(org.body));
  ids.organizerId = org.body.data.id;
  cleanup.organizers.push(ids.organizerId);

  const method = await ids.org('POST', '/organizer/payment-methods', {
    kind: 'bank_transfer', label: 'ZELLE', instructions: 'Zelle to pay@houston-nights.test with the reference in the memo.',
  });
  assert.equal(method.status, 201, JSON.stringify(method.body));
  ids.methodId = method.body.data.id;

  const ev = await ids.org('POST', '/events', {
    title: `Zelle Gala ${stamp}`, country: 'US', timezone: 'America/Chicago', admissionType: 'general',
    startsAt: new Date(Date.now() + 20 * 86400e3).toISOString(),
    endsAt: new Date(Date.now() + 20 * 86400e3 + 3 * 3600e3).toISOString(),
  });
  assert.equal(ev.status, 201, JSON.stringify(ev.body));
  ids.eventId = ev.body.data.id;
  ids.slug = ev.body.data.slug;
  cleanup.events.push(ids.eventId);
  const tier = await ids.org('POST', `/events/${ids.eventId}/tiers`, { name: 'Table', priceCents: 125000, quantity: 10 });
  assert.equal(tier.status, 201, JSON.stringify(tier.body));
  ids.tierId = tier.body.data.id;
  const { data: terms } = await supabase.from('terms_versions').select('id').eq('audience', 'organizer').eq('is_current', true).single();
  const { error } = await supabase.from('events').update({
    status: 'published', accepts_stripe: false, accepts_manual: true, terms_accepted_id: terms.id,
    commission_pct: 1.5, currency: 'USD', holder_details: 'off',
  }).eq('id', ids.eventId);
  assert.ifError(error);

  ids.admin = client();
  ids.adminUser = await signUp(ids.admin, 'admin', 'admin');

  // A buyer reserves one table and pays by Zelle; the organizer marks it paid.
  const buyer = client();
  const hold = await buyer('POST', `/public/events/${ids.slug}/hold`, { lines: [{ tierId: ids.tierId, quantity: 1 }] });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const res = await buyer('POST', `/public/reservations/${hold.body.data.reservationId}/offline`, {
    methodId: ids.methodId, name: 'Azeez Buyer', email: `buyer-${randomUUID().slice(0, 8)}@eventsli-test.invalid`,
    acceptTerms: true, signature: { method: 'typed', name: 'Azeez Buyer' },
  }, { 'x-access-token': hold.body.data.reservationToken });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  ids.offlineId = res.body.data.id;

  const paid = await ids.org('POST', `/events/${ids.eventId}/offline-payments/${ids.offlineId}/confirm`, {
    amountCents: 125000, reference: 'ZELLE-1CB6',
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  ids.orderId = paid.body.data.order_id;
});

after(async () => {
  if (settingBefore) {
    await supabase.from('platform_settings').upsert({ key: 'offline_checkout', value: settingBefore }, { onConflict: 'key' });
  }
  for (const id of cleanup.events) {
    const { data: orders } = await supabase.from('orders').select('id').eq('event_id', id);
    const orderIds = (orders || []).map((o) => o.id);
    await supabase.from('offline_payments').delete().eq('event_id', id);
    if (orderIds.length) {
      await supabase.from('tickets').delete().in('order_id', orderIds);
      await supabase.from('ledger_entries').delete().in('order_id', orderIds);
      await supabase.from('order_items').delete().in('order_id', orderIds);
      await supabase.from('orders').delete().in('id', orderIds);
    }
    await supabase.from('reservations').delete().eq('event_id', id);
    await supabase.from('events').delete().eq('id', id);
  }
  for (const id of cleanup.organizers) {
    await supabase.from('organizer_payment_methods').delete().eq('organizer_id', id);
    await supabase.from('organizers').delete().eq('id', id);
  }
  await supabase.from('admin_audit').delete().in('actor_id', cleanup.profiles);
  for (const id of cleanup.profiles) {
    await supabase.from('terms_acceptances').delete().eq('user_id', id);
    await supabase.from('sessions').delete().eq('user_id', id);
    await supabase.from('profiles').delete().eq('id', id);
  }
  await new Promise((r) => server.close(r));
});

test('the admin log lists the Zelle payment, who confirmed it and the commission it owes', async () => {
  const list = await ids.admin('GET', `/admin/offline-payments?organizerId=${ids.organizerId}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.data.length, 1);
  const row = list.body.data[0];
  assert.equal(row.id, ids.offlineId);
  assert.equal(row.status, 'paid');
  assert.equal(row.amountCents, 125000);
  assert.equal(row.currency, 'USD');
  assert.equal(row.method, 'ZELLE');
  assert.equal(row.commissionCents, 1875, '1.5% of $1,250');
  assert.equal(row.commissionOwed, true);
  assert.equal(row.confirmedBy.email, ids.orgUser.email);
  assert.equal(row.paymentReference, 'ZELLE-1CB6');
  assert.equal(row.orderId, ids.orderId);
  assert.equal(row.event.id, ids.eventId);
  assert.equal(row.event.commissionPct, 1.5);
  assert.match(row.organizer.name, /Houston Nights/);

  const usd = list.body.meta.totals.byCurrency.USD;
  assert.deepEqual(
    { paidCents: usd.paidCents, paidCount: usd.paidCount, commissionCents: usd.commissionCents },
    { paidCents: 125000, paidCount: 1, commissionCents: 1875 },
  );
  assert.equal(list.body.meta.totals.byStatus.paid, 1);
});

test('search finds it by buyer, by reference and by event title; a status filter narrows', async () => {
  for (const q of ['Azeez', 'ZELLE-1CB6', `Zelle Gala ${stamp}`]) {
    const r = await ids.admin('GET', `/admin/offline-payments?q=${encodeURIComponent(q)}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.some((x) => x.id === ids.offlineId), `found by "${q}"`);
  }
  const none = await ids.admin('GET', `/admin/offline-payments?organizerId=${ids.organizerId}&status=awaiting`);
  assert.equal(none.status, 200);
  assert.equal(none.body.data.length, 0);
  assert.equal(none.body.meta.totals.byStatus.paid, 1, 'totals ignore the status chip');
});

test('its history says who reserved, who confirmed, and the amount', async () => {
  const r = await ids.admin('GET', `/admin/offline-payments/${ids.offlineId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const actions = r.body.data.history.map((h) => h.action);
  assert.ok(actions.includes('offline.reserved'), actions.join(','));
  const confirmed = r.body.data.history.find((h) => h.action === 'offline.confirmed');
  assert.ok(confirmed, actions.join(','));
  assert.equal(confirmed.actor.email, ids.orgUser.email);
  assert.equal(confirmed.amountCents, 125000);

  const missing = await ids.admin('GET', `/admin/offline-payments/${randomUUID()}`);
  assert.equal(missing.status, 404);
});

test('the commission is owed on the overview and ready to invoice', async () => {
  const ready = await ids.admin('GET', '/admin/invoices/ready');
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  const mine = ready.body.data.find((x) => x.event.id === ids.eventId);
  assert.ok(mine, 'the event is in Ready to invoice');
  assert.equal(mine.currency, 'USD');
  assert.equal(mine.uninvoicedCents, 1875);

  const overview = await ids.admin('GET', '/admin/overview?days=30');
  assert.equal(overview.status, 200);
  assert.ok(overview.body.data.sales.USD.grossCents >= 125000);
  assert.ok(overview.body.data.receivables.USD.uninvoicedCents >= 1875);
});

test('a paid sale at 0% is named, with the event and its rate now', async () => {
  // The owner's case: $2,450 of Zelle sales, $0.00 owed — the event at 0%.
  await supabase.from('events').update({ commission_pct: 0 }).eq('id', ids.eventId);
  const buyer = client();
  const hold = await buyer('POST', `/public/events/${ids.slug}/hold`, { lines: [{ tierId: ids.tierId, quantity: 1 }] });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const res = await buyer('POST', `/public/reservations/${hold.body.data.reservationId}/offline`, {
    methodId: ids.methodId, name: 'Adam Buyer', email: `buyer-${randomUUID().slice(0, 8)}@eventsli-test.invalid`,
    acceptTerms: true, signature: { method: 'typed', name: 'Adam Buyer' },
  }, { 'x-access-token': hold.body.data.reservationToken });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const paid = await ids.org('POST', `/events/${ids.eventId}/offline-payments/${res.body.data.id}/confirm`, { amountCents: 125000 });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));

  const list = await ids.admin('GET', `/admin/offline-payments?organizerId=${ids.organizerId}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const free = list.body.data.find((r) => r.id === res.body.data.id);
  assert.equal(free.commissionCents, 0);
  assert.equal(free.event.commissionPct, 0);
  assert.deepEqual(list.body.meta.totals.noCommission, [{
    eventId: ids.eventId, currency: 'USD', count: 1, paidCents: 125000,
    title: `Zelle Gala ${stamp}`, commissionPct: 0, commissionFixedCents: 0,
  }]);
  assert.equal(list.body.meta.totals.byCurrency.USD.commissionCents, 1875, 'the 1.5% sale still counts');
});

test('Fees & payouts: card processing, Eventsli and the organizer, per event and across events', async () => {
  // One card sale on the organizer's own Stripe account, as the checkout stores it.
  const { data: card, error } = await supabase.from('orders').insert({
    event_id: ids.eventId, organizer_id: ids.organizerId, channel: 'stripe', status: 'paid', currency: 'USD',
    quantity: 1, subtotal_cents: 10000, event_tax_cents: 0, commission_cents: 150, commission_tax_cents: 0,
    payment_fee_cents: 0, fee_bearer: 'organizer', buyer_total_cents: 10000, organizer_net_cents: 9530,
    stripe_cost_cents: 320, charge_model: 'direct', stripe_account_id: 'acct_test_fees', paid_at: new Date().toISOString(),
    guest_name: 'Card Buyer', guest_email: `card-${stamp}@eventsli-test.invalid`,
  }).select('id').single();
  assert.ifError(error);
  ids.cardOrder = card.id;

  const r = await ids.org('GET', `/events/${ids.eventId}/fees`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const f = r.body.data;
  assert.equal(f.currency, 'USD');
  assert.deepEqual(
    { orders: f.card.orders, paid: f.card.buyersPaidCents, stripe: f.card.processingCents, eventsli: f.card.eventsliCents, keep: f.card.keepCents },
    { orders: 1, paid: 10000, stripe: 320, eventsli: 150, keep: 9530 },
  );
  // Two Zelle sales of $1,250: one at 1.5% ($18.75), one at 0%.
  assert.deepEqual(
    { orders: f.offline.orders, paid: f.offline.buyersPaidCents, stripe: f.offline.processingCents, eventsli: f.offline.eventsliCents, keep: f.offline.keepCents },
    { orders: 2, paid: 250000, stripe: 0, eventsli: 1875, keep: 248125 },
  );
  assert.equal(f.offline.owedCents, 1875);
  assert.equal(f.totals.keepCents + f.totals.processingCents + f.totals.eventsliCents + f.totals.refundedCents, f.totals.buyersPaidCents);
  assert.equal(f.rates.stripePct > 0, true);
  assert.equal(f.examples[0].priceCents, 125000, "the event's own ticket price");
  assert.equal(f.examples[0].offline.youGetCents, 125000, 'the event is at 0% now');

  const all = await ids.org('GET', '/organizer/fees');
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.equal(all.body.data.currencies.USD.totals.keepCents, f.totals.keepCents);
  assert.equal(all.body.data.events[0].id, ids.eventId);

  // The event summary's "net" counts a Zelle sale's commission once, not twice.
  const { data: summary } = await supabase.rpc('event_sales_summary', { p_event_id: ids.eventId, p_days: 30 });
  assert.equal(Number(summary.netCents), 9530 + 248125);

  // Another organizer cannot read it.
  const stranger = client();
  await signUp(stranger, 'stranger');
  const denied = await stranger('GET', `/events/${ids.eventId}/fees`);
  assert.ok([403, 404].includes(denied.status), String(denied.status));
});

/** A buyer reserves one ticket to pay offline; returns the reservation id. */
async function reserveOne(name) {
  const buyer = client();
  const hold = await buyer('POST', `/public/events/${ids.slug}/hold`, { lines: [{ tierId: ids.tierId, quantity: 1 }] });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const res = await buyer('POST', `/public/reservations/${hold.body.data.reservationId}/offline`, {
    methodId: ids.methodId, name, email: `buyer-${randomUUID().slice(0, 8)}@eventsli-test.invalid`,
    acceptTerms: true, signature: { method: 'typed', name },
  }, { 'x-access-token': hold.body.data.reservationToken });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.id;
}

test('organizer: archive a closed reservation, never an awaiting one; delete only what never took money', async () => {
  const waiting = await reserveOne('Fadi Waiting');
  const cancelled = await reserveOne('Fadi Cancelled');
  const c = await ids.org('POST', `/events/${ids.eventId}/offline-payments/${cancelled}/cancel`, { reason: 'hold released' });
  assert.equal(c.status, 200, JSON.stringify(c.body));

  // Archive: the paid one goes, the awaiting one is refused.
  const a = await ids.org('POST', `/events/${ids.eventId}/offline-payments/archive`, { ids: [ids.offlineId, waiting] });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.data.changed, 1);
  assert.deepEqual(a.body.data.refused, [waiting]);
  const list = await ids.org('GET', `/events/${ids.eventId}/offline-payments`);
  assert.ok(list.body.data.payments.find((p) => p.id === ids.offlineId).archivedAt, 'archived, still listed');
  assert.equal(list.body.data.payments.find((p) => p.id === ids.offlineId).status, 'paid', 'nothing else changed');

  // Restore.
  const back = await ids.org('POST', `/events/${ids.eventId}/offline-payments/archive`, { ids: [ids.offlineId], archived: false });
  assert.equal(back.body.data.changed, 1);

  // Delete: a typed word and a reason; the paid one is refused, the cancelled one goes.
  const noWord = await ids.org('POST', `/events/${ids.eventId}/offline-payments/delete`, { ids: [cancelled], reason: 'test reservation' });
  assert.equal(noWord.status, 400);
  const d = await ids.org('POST', `/events/${ids.eventId}/offline-payments/delete`, {
    ids: [cancelled, ids.offlineId], reason: 'test reservation', confirm: 'DELETE',
  });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.data.deleted, 1);
  assert.deepEqual(d.body.data.refused, [ids.offlineId]);
  const { count } = await supabase.from('offline_payments').select('id', { count: 'exact', head: true }).eq('id', cancelled);
  assert.equal(count, 0);
  const { count: paidStill } = await supabase.from('offline_payments').select('id', { count: 'exact', head: true }).eq('id', ids.offlineId);
  assert.equal(paidStill, 1, 'a sale record is never deleted');

  // The payment log keeps who, what and why.
  const log = await ids.org('GET', `/events/${ids.eventId}/payment-audit`);
  const gone = log.body.data.find((x) => x.action === 'offline.deleted' && x.offlinePaymentId === cancelled);
  assert.ok(gone, 'deletion logged');
  assert.equal(gone.reason, 'test reservation');
  assert.equal(gone.details.buyer.name, 'Fadi Cancelled');
  assert.equal(gone.actor.email, ids.orgUser.email);
  assert.ok(log.body.data.some((x) => x.action === 'offline.archived'), 'archiving logged');

  ids.waiting = waiting;
});

test('admin: archived ones are left out unless asked for; export; archive and delete across organizers', async () => {
  const a = await ids.admin('POST', '/admin/offline-payments/archive', { ids: [ids.offlineId] });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.data.changed, 1);

  const active = await ids.admin('GET', `/admin/offline-payments?organizerId=${ids.organizerId}`);
  assert.ok(!active.body.data.some((r) => r.id === ids.offlineId), 'hidden by default');
  const only = await ids.admin('GET', `/admin/offline-payments?organizerId=${ids.organizerId}&archived=only`);
  assert.deepEqual(only.body.data.map((r) => r.id), [ids.offlineId]);
  assert.ok(only.body.data[0].archivedAt);

  const exp = await ids.admin('GET', `/admin/offline-payments/export?organizerId=${ids.organizerId}&archived=include`);
  assert.equal(exp.status, 200, JSON.stringify(exp.body));
  assert.ok(exp.body.data.length >= 3);
  assert.ok(exp.body.data.every((r) => r.organizer.id === ids.organizerId));

  // Expire the waiting one, then an admin deletes it.
  const c = await ids.org('POST', `/events/${ids.eventId}/offline-payments/${ids.waiting}/cancel`, {});
  assert.equal(c.status, 200);
  const d = await ids.admin('POST', '/admin/offline-payments/delete', { ids: [ids.waiting, ids.offlineId], reason: 'clearing test data', confirm: 'DELETE' });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.data.deleted, 1);
  assert.deepEqual(d.body.data.refused, [ids.offlineId]);
  const { count } = await supabase.from('admin_audit').select('id', { count: 'exact', head: true })
    .eq('actor_id', ids.adminUser.id).eq('action', 'offline.deleted');
  assert.equal(count, 1, 'in the audit log too');

  const orgTry = await ids.org('POST', '/admin/offline-payments/archive', { ids: [ids.offlineId] });
  assert.equal(orgTry.status, 403);
});

test('only admins can read it', async () => {
  const r = await ids.org('GET', '/admin/offline-payments');
  assert.equal(r.status, 403);
});
