const { supabase } = require('../config/supabase');
const { safeSearch } = require('../utils/search');
const { fetchAll } = require('../utils/fetchAll');
const offline = require('./offlineCheckoutService');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY PAYMENT TAKEN OUTSIDE STRIPE, FOR THE ADMIN (2026-11-29).
 *
 * The owner: "organizer buy with these [Zelle] — we do not have any commission
 * on him or any logs in admin dashboard". The money path was whole — each
 * "Mark as paid" writes a manual order, books Eventsli's commission as owed
 * (ledger channel 'manual') and logs to payment_audit — but no admin screen
 * read any of it. The organizer saw "Confirmed by …"; the admin saw nothing.
 *
 * Read-only. Commission is the breakdown frozen on the reservation, which is
 * exactly what offline_confirm wrote to the order and the ledger. It counts
 * only while the reservation is `paid`: a void or refund reverses it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const STATUSES = ['awaiting', 'paid', 'expired', 'cancelled', 'voided', 'refunded'];

const LIST_COLUMNS = 'id, status, reference_code, amount_cents, currency, breakdown, buyer, method, due_at, created_at, '
  + 'confirmed_at, confirmed_by, payment_reference, order_id, closed_at, close_reason, buyer_sent_at, '
  + 'proof_path, proof_uploaded_at, event_id, organizer_id, archived_at';

const cents = (v) => Math.max(0, Math.round(Number(v) || 0));

/** Eventsli's commission (and its tax) on one reservation, from its frozen price. */
function commissionOf(row) {
  const b = row.breakdown || {};
  return cents(b.commissionCents) + cents(b.commissionTaxCents);
}

/** Events whose title matches, so a search finds "the Adel event" too. */
async function eventIdsMatching(q) {
  const { data, error } = await supabase.from('events').select('id').ilike('title', `%${q}%`).limit(200);
  if (error) throw new Error(error.message);
  return (data || []).map((e) => e.id);
}

/** The PostgREST `or` filter for a search: reference, buyer, payer reference or event. */
function searchFilter(q, eventIds) {
  const parts = [
    `reference_code.ilike.*${q}*`,
    `payment_reference.ilike.*${q}*`,
    `buyer->>name.ilike.*${q}*`,
    `buyer->>email.ilike.*${q}*`,
  ];
  if (eventIds.length) parts.push(`event_id.in.(${eventIds.join(',')})`);
  return parts.join(',');
}

function applyFilters(query, { organizerId, eventId, since, search, archived = 'exclude' }) {
  let out = query;
  // Archived reservations (2026-11-29) are left out unless asked for.
  if (archived === 'only') out = out.not('archived_at', 'is', null);
  else if (archived !== 'include') out = out.is('archived_at', null);
  if (organizerId) out = out.eq('organizer_id', organizerId);
  if (eventId) out = out.eq('event_id', eventId);
  if (since) out = out.gte('created_at', since);
  if (search) out = out.or(search);
  return out;
}

/**
 * Per currency, over every row the filters (not the status chip) match:
 * what was received, what Eventsli is owed on it, and how many in each state.
 * CAD and USD are never added together.
 */
async function totalsFor(filters) {
  const rows = await fetchAll(({ from, to }, first) => applyFilters(
    supabase.from('offline_payments')
      .select('id, status, currency, amount_cents, breakdown, event_id', first ? { count: 'exact' } : undefined),
    filters,
  ).order('id').range(from, to), { what: 'offline payments' });

  const byCurrency = {};
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  // Paid sales that earned Eventsli nothing, by event (2026-11-29: $2,450 of
  // Zelle sales showed $0.00 owed — the event was at 0% when they sold).
  const uncharged = new Map();
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    const t = byCurrency[r.currency] || (byCurrency[r.currency] = {
      paidCents: 0, paidCount: 0, commissionCents: 0, awaitingCents: 0, awaitingCount: 0,
    });
    if (r.status === 'paid') {
      t.paidCents += cents(r.amount_cents);
      t.paidCount += 1;
      t.commissionCents += commissionOf(r);
      if (commissionOf(r) === 0 && cents(r.amount_cents) > 0) {
        const u = uncharged.get(r.event_id) || { eventId: r.event_id, currency: r.currency, count: 0, paidCents: 0 };
        u.count += 1;
        u.paidCents += cents(r.amount_cents);
        uncharged.set(r.event_id, u);
      }
    } else if (r.status === 'awaiting') {
      t.awaitingCents += cents(r.amount_cents);
      t.awaitingCount += 1;
    }
  }

  const events = await namesFor('events', 'title, commission_pct, commission_fixed_cents', [...uncharged.keys()]);
  const noCommission = [...uncharged.values()].map((u) => {
    const ev = events.get(u.eventId);
    return {
      ...u,
      title: ev?.title || null,
      // The rate NOW — if still 0, every future sale is uncharged too.
      commissionPct: Number(ev?.commission_pct) || 0,
      commissionFixedCents: cents(ev?.commission_fixed_cents),
    };
  }).sort((a, b) => b.paidCents - a.paidCents);

  return { count: rows.length, byStatus, byCurrency, noCommission };
}

async function namesFor(table, column, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const { data, error } = await supabase.from(table).select(`id, ${column}`).in('id', list);
  if (error) throw new Error(error.message);
  return new Map((data || []).map((r) => [r.id, r]));
}

/**
 * One page of offline payments, newest first, plus the totals.
 * @param {object} o
 * @param {{from:number,to:number,page:number,limit:number}} o.p  from parsePagination
 */
async function list({ p, status, organizerId, eventId, since, q, archived = 'exclude' }) {
  const text = safeSearch(q);
  const filters = {
    organizerId, eventId, since, archived,
    search: text ? searchFilter(text, await eventIdsMatching(text)) : null,
  };

  let query = applyFilters(supabase.from('offline_payments').select(LIST_COLUMNS, { count: 'exact' }), filters);
  if (status) query = query.eq('status', status);

  const [{ data, error, count }, totals] = await Promise.all([
    query.order('created_at', { ascending: false }).order('id').range(p.from, p.to),
    totalsFor(filters),
  ]);
  if (error) throw new Error(error.message);
  const rows = data || [];

  const [events, organizers, people] = await Promise.all([
    namesFor('events', 'title, slug, timezone, commission_pct, commission_fixed_cents', rows.map((r) => r.event_id)),
    namesFor('organizers', 'display_name', rows.map((r) => r.organizer_id)),
    offline.peopleById(rows.map((r) => r.confirmed_by)),
  ]);

  return {
    count,
    totals,
    rows: rows.map((r) => {
      const ev = events.get(r.event_id);
      const commission = commissionOf(r);
      return {
        id: r.id,
        status: r.status,
        reference: r.reference_code,
        amountCents: cents(r.amount_cents),
        currency: r.currency,
        // What Eventsli is owed on it — while it stands. A void or refund
        // reversed it, and an unpaid reservation has not earned it yet.
        commissionCents: commission,
        commissionOwed: r.status === 'paid',
        tickets: cents(r.breakdown?.quantity),
        method: r.method?.label || null,
        buyer: { name: r.buyer?.name || null, email: r.buyer?.email || null, phone: r.buyer?.phone || null },
        createdAt: r.created_at,
        dueAt: r.due_at,
        buyerSentAt: r.buyer_sent_at || null,
        hasReceipt: Boolean(r.proof_uploaded_at),
        confirmedAt: r.confirmed_at,
        confirmedBy: r.confirmed_by ? people.get(r.confirmed_by) || { name: null, email: null } : null,
        paymentReference: r.payment_reference,
        orderId: r.order_id,
        closedAt: r.closed_at,
        closeReason: r.close_reason,
        archivedAt: r.archived_at || null,
        event: ev ? {
          id: ev.id, title: ev.title, slug: ev.slug, timezone: ev.timezone,
          commissionPct: Number(ev.commission_pct) || 0,
          commissionFixedCents: cents(ev.commission_fixed_cents),
        } : { id: r.event_id },
        organizer: { id: r.organizer_id, name: organizers.get(r.organizer_id)?.display_name || null },
      };
    }),
  };
}

/**
 * One offline payment's history, oldest first: reserved, receipt uploaded,
 * "I've sent it", confirmed (by whom), voided or refunded — and the buyer's
 * receipt as a 15-minute link.
 */
async function detail(offlineId) {
  const { data: row, error } = await supabase
    .from('offline_payments').select('id, order_id, proof_path').eq('id', offlineId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) {
    const err = new Error('That offline payment does not exist.');
    err.code = 'NOT_FOUND';
    throw err;
  }

  // The order's own entries (void, refund) carry the order id but not always
  // the reservation's, so both are asked for.
  let query = supabase
    .from('payment_audit')
    .select('id, created_at, action, order_id, amount_cents, currency, actor_id, actor_role, reason, payload')
    .order('created_at', { ascending: true })
    .limit(200);
  query = row.order_id
    ? query.or(`offline_payment_id.eq.${row.id},order_id.eq.${row.order_id}`)
    : query.eq('offline_payment_id', row.id);

  const [{ data: audit, error: auditError }, links] = await Promise.all([
    query,
    offline.proofLinks([row.proof_path]),
  ]);
  if (auditError) throw new Error(auditError.message);
  const people = await offline.peopleById((audit || []).map((a) => a.actor_id));

  return {
    id: row.id,
    receiptUrl: row.proof_path ? links.get(row.proof_path) || null : null,
    history: (audit || []).map((a) => ({
      id: a.id,
      at: a.created_at,
      action: a.action,
      amountCents: a.amount_cents === null ? null : Number(a.amount_cents),
      currency: a.currency,
      role: a.actor_role,
      actor: a.actor_id ? people.get(a.actor_id) || null : null,
      reason: a.reason,
      details: a.payload || {},
    })),
  };
}

/**
 * Everything the filters match, for a download (2026-11-29): the list's own
 * rows, up to 5,000, so the file says exactly what the screen does.
 */
async function exportRows(filters) {
  const all = [];
  for (let page = 0; page < 25; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const { rows, count } = await list({ ...filters, p: { from: page * 200, to: page * 200 + 199 } });
    all.push(...rows);
    if (all.length >= (count || 0) || rows.length < 200) break;
  }
  return all;
}

module.exports = { STATUSES, list, detail, commissionOf, exportRows };
