const { supabase } = require('../config/supabase');
const { parsePagination, applyPagination, buildMeta } = require('../middleware/pagination');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const { safeSearch } = require('../utils/search');
const signatures = require('../services/signatureService');
const orderContact = require('../services/orderContactService');
const addonService = require('../services/addonService');
const { writeAudit } = require('../services/auditService');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * What the organizer sold, and who is coming.
 *
 * `GET /events/:id/manual-sales` has always existed — and it filters
 * `channel = 'manual'`, so an organizer could see the cash they took at the
 * door and NOTHING about the tickets sold online. No order list, no door list,
 * no way to answer "did the Smiths' booking go through". For a platform whose
 * whole point is selling online, that was the gap an organizer hit first.
 *
 * Two views, because they answer two different questions:
 *
 *   /orders     one row per TRANSACTION — money. What was charged, to whom,
 *               through which channel, and what the organizer nets after our
 *               commission.
 *   /attendees  one row per TICKET — people. Who is arriving, where they sit,
 *               and whether they have walked in yet. This is the door list.
 *
 * An order of six tickets is one row in the first and six in the second. They
 * are not two shapes of the same list, and collapsing them into one endpoint
 * with a flag would make both worse.
 *
 * WHAT IS DELIBERATELY NOT HERE: the payment fee, and anything Stripe-side. The
 * fee may be borne by the buyer or by the organizer (BRD §06) and the organizer
 * does not need to reconcile our cost of collection — `organizer_net_cents` is
 * the number that is theirs, and it is snapshotted per order so a later rate
 * change never rewrites history.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// The FK is named explicitly because `orders` references `profiles` TWICE —
// `user_id` (who bought it) and `recorded_by` (which member of staff rang up a
// door sale). An unhinted embed is ambiguous and PostgREST refuses the whole
// query: "more than one relationship was found". Worse, if it ever resolved to
// `recorded_by` it would silently label every manual sale with the name of the
// person who took the cash instead of the person who paid it.
const ORDER_SELECT = `
  id, channel, status, currency, quantity,
  subtotal_cents, discount_cents, event_tax_cents,
  commission_cents, commission_tax_cents, buyer_total_cents, organizer_net_cents,
  guest_name, guest_email, guest_phone, manual_method, manual_note,
  created_at, paid_at, reservation_id,
  profiles!orders_user_id_fkey ( full_name, email ),
  event_hosts ( id, name )
`;

// ─── GET /events/:eventId/orders ────────────────────────────────────────────
/**
 * Every order on the event, both channels, newest first.
 *
 * `?channel=` and `?status=` narrow it; `?q=` matches the buyer. Defaults to
 * paid orders only — an abandoned checkout leaves a `pending` row behind, and a
 * sales list padded with carts nobody completed misstates the takings.
 */
async function orders(req, res, next) {
  try {
    const p = parsePagination(req, {
      sortable: ['created_at', 'paid_at', 'buyer_total_cents'], defaultSort: 'created_at',
    });

    let query = supabase
      .from('orders')
      .select(ORDER_SELECT, { count: 'exact' })
      .eq('event_id', req.params.eventId);

    // `status=all` is the explicit way to see the abandoned ones.
    const status = String(req.query.status || 'paid');
    if (status !== 'all') query = query.eq('status', status);
    if (req.query.channel) query = query.eq('channel', req.query.channel);

    if (p.q) {
      // Escaped: a comma or a parenthesis reaches PostgREST as `or()` syntax
      // rather than as text being searched for.
      const safe = safeSearch(p.q);
      if (safe) {
        // A signed-in buyer's row shows their ACCOUNT name and email, which the
        // guest columns do not hold — so searching only those found nothing for
        // a name that was right there on the screen. Matching accounts are
        // looked up first and included by id.
        const { data: people } = await supabase
          .from('profiles').select('id')
          .or(`full_name.ilike.%${safe}%,email.ilike.%${safe}%`)
          .limit(200);
        const accountIds = (people || []).map((row) => row.id);
        const clauses = [`guest_name.ilike.%${safe}%`, `guest_email.ilike.%${safe}%`];
        if (accountIds.length) clauses.push(`user_id.in.(${accountIds.join(',')})`);
        query = query.or(clauses.join(','));
      }
    }

    const { data, error, count } = await applyPagination(query, p);
    if (error) throw new Error(error.message);

    const rows = (data || []).map(shapeOrder);

    /**
     * Which of these orders the buyer signed for (the checkout signature,
     * 2026-11-15). FAIL SOFT: the order list is the organizer's view of their
     * money and must not go dark because the signatures table is missing (a
     * deploy ahead of its migration) — the rows show without the mark instead.
     */
    try {
      const signed = await signatures.signedReservations((data || []).map((o) => o.reservation_id));
      rows.forEach((row, i) => { row.signed = signed.has(data[i].reservation_id); });
    } catch (err) {
      logger.warn({ err: err.message, eventId: req.params.eventId }, 'could not read order signatures');
    }

    /**
     * What each order bought on top of its tickets (add-ons, 2026-11-23) — the
     * organizer delivers them, so they must see who paid for which. Fail soft
     * for the same reason as the signatures: rows show without them instead.
     */
    rows.forEach((row) => { row.addons = []; });
    try {
      const addons = await addonService.forOrders(data || []);
      rows.forEach((row) => { row.addons = addons.get(row.id) || []; });
    } catch (err) {
      logger.warn({ err: err.message, eventId: req.params.eventId }, 'could not read order add-ons');
    }

    return sendOk(res, rows, {
      pagination: buildMeta(p, count),
      // Totals for the WHOLE filtered set, not for this page. A footer that sums
      // the twenty-five rows on screen and calls it revenue is worse than no
      // footer, because it looks like an answer.
      meta: await totals(req.params.eventId, status, req.query.channel),
    });
  } catch (err) { return next(err); }
}

// ─── GET /events/:eventId/attendees ─────────────────────────────────────────
/**
 * The door list. One row per ticket, with its seat and whether it has scanned.
 *
 * The QR is NOT included. This endpoint exists so an organizer can see who is
 * coming; putting the admission credential for every ticket into a paginated
 * list an organizer can screenshot would make it a bearer token for the whole
 * event. Scanning is the gate's job and the gate has its own device auth.
 */
async function attendees(req, res, next) {
  try {
    const p = parsePagination(req, {
      sortable: ['created_at', 'attendee_name'], defaultSort: 'created_at',
    });

    let query = supabase
      .from('tickets')
      .select(`
        id, attendee_name, attendee_email, status, scanned_at, created_at,
        transfer_count, transferred_from,
        issued_table_label, issued_section, issued_row, issued_seat_number,
        seats ( section_key, row_label, seat_number ),
        tables ( label, section_name ),
        ticket_tiers ( name ),
        orders!inner ( id, channel, status, guest_name, guest_email )
      `, { count: 'exact' })
      .eq('event_id', req.params.eventId)
      .eq('orders.status', 'paid');

    if (req.query.status) query = query.eq('status', req.query.status);
    // `?checkedIn=true|false` — the two questions actually asked at a door.
    if (req.query.checkedIn === 'true') query = query.not('scanned_at', 'is', null);
    if (req.query.checkedIn === 'false') query = query.is('scanned_at', null);

    // Offline conflicts: tickets two doors let in while out of signal (the
    // second admission is flagged when its phone uploads, 20261108090000).
    // Both guests are inside; the organizer follows up. Few per event, so the
    // ids are read first and the list filtered to them.
    const conflictIds = await conflictedTickets(req.params.eventId);
    if (req.query.checkedIn === 'conflict') {
      query = query.in('id', conflictIds.size ? [...conflictIds.keys()] : ['00000000-0000-0000-0000-000000000000']);
    }

    if (p.q) {
      const safe = safeSearch(p.q);
      if (safe) query = query.or(`attendee_name.ilike.%${safe}%,attendee_email.ilike.%${safe}%`);
    }

    const { data, error, count } = await applyPagination(query, p);
    if (error) throw new Error(error.message);

    const [{ count: admitted }, { count: issued }] = await Promise.all([
      supabase.from('tickets').select('id', { count: 'exact', head: true })
        .eq('event_id', req.params.eventId).not('scanned_at', 'is', null),
      supabase.from('tickets').select('id', { count: 'exact', head: true })
        .eq('event_id', req.params.eventId).eq('status', 'valid'),
    ]);

    return sendOk(res, (data || []).map((t) => ({ ...shapeAttendee(t), conflict: conflictIds.has(t.id), conflictKind: conflictIds.get(t.id) || null })), {
      pagination: buildMeta(p, count),
      meta: { admitted: Number(admitted) || 0, valid: Number(issued) || 0 },
    });
  } catch (err) { return next(err); }
}

/**
 * Summed over every matching row, IN the database, not over the page.
 *
 * This used to select the amount columns of every matching order and add them
 * up here, with the query's error ignored — so past PostgREST's row cap the
 * totals were silently low, and a failed read showed zero sales. Grouped by
 * currency: summing across currencies would be a number that is simply wrong.
 * Net is what the organizer keeps, door sales included (see the migration).
 */
async function totals(eventId, status, channel) {
  const { data, error } = await supabase.rpc('event_order_totals', {
    p_event_id: eventId, p_status: status, p_channel: channel || null,
  });
  if (error) throw new Error(error.message);
  return data || { totals: {}, byChannel: { stripe: 0, manual: 0 } };
}

function shapeOrder(o) {
  const account = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
  return {
    id: o.id,
    channel: o.channel,
    status: o.status,
    currency: o.currency,
    tickets: Number(o.quantity),
    buyer: {
      // The ORDER's own contact first, the account's after (changed
      // 2026-11-23). It used to be the other way round, but the ticket email
      // (ticketController.loadForEmail) and the door's "who to expect"
      // (check_in_ticket) both read the order's fields first — so the list
      // showed one address while the tickets went to another. And it is the
      // order's contact an organizer can now correct (orderContactService).
      name: o.guest_name || account?.full_name || null,
      email: o.guest_email || account?.email || null,
      phone: o.guest_phone || null,
      hasAccount: !!account,
    },
    // Whose guest they said they are at checkout (2026-11-23), or null.
    guestOf: o.event_hosts ? { id: o.event_hosts.id, name: o.event_hosts.name } : null,
    subtotalCents: Number(o.subtotal_cents),
    discountCents: Number(o.discount_cents),
    taxCents: Number(o.event_tax_cents),
    buyerPaidCents: Number(o.buyer_total_cents),
    commissionCents: Number(o.commission_cents) + Number(o.commission_tax_cents),
    // What the organizer keeps. On the card path Stripe has already taken our
    // commission off. On the manual path they collected the whole amount and
    // owe us the commission, so it comes off here — the same figure the totals
    // and the dashboards use, rather than the gross the row used to show.
    organizerNetCents: Number(o.organizer_net_cents)
      - (o.channel === 'manual' ? Number(o.commission_cents) + Number(o.commission_tax_cents) : 0),
    manual: o.channel === 'manual' ? { method: o.manual_method, note: o.manual_note } : null,
    createdAt: o.created_at,
    paidAt: o.paid_at,
  };
}

/**
 * Tickets at this event with an offline conflict, and which kind:
 *   'twice'   two phones with no signal both let the ticket in
 *   'refused' a phone with no signal let in a ticket the server refuses —
 *             cancelled or refunded after its last sync, passed on, a forged
 *             code (2026-12-04). The more serious, so it wins.
 */
async function conflictedTickets(eventId) {
  const { data, error } = await supabase
    .from('scans').select('ticket_id, result')
    .eq('event_id', eventId).eq('conflict', true)
    .not('ticket_id', 'is', null)
    .limit(5000);
  if (error) throw new Error(`could not read door conflicts: ${error.message}`);
  const kinds = new Map();
  for (const r of data || []) {
    const kind = r.result === 'duplicate' ? 'twice' : 'refused';
    if (kinds.get(r.ticket_id) !== 'refused') kinds.set(r.ticket_id, kind);
  }
  return kinds;
}

function shapeAttendee(t) {
  const seat = Array.isArray(t.seats) ? t.seats[0] : t.seats;
  const table = Array.isArray(t.tables) ? t.tables[0] : t.tables;
  const tier = Array.isArray(t.ticket_tiers) ? t.ticket_tiers[0] : t.ticket_tiers;
  const order = Array.isArray(t.orders) ? t.orders[0] : t.orders;

  return {
    ticketId: t.id,
    orderId: order?.id || null,
    channel: order?.channel || null,
    // Falls back to the buyer: most tickets are bought for the buyer themselves
    // and carry no separate attendee name, and a door list of blanks is useless.
    name: t.attendee_name || order?.guest_name || null,
    email: t.attendee_email || order?.guest_email || null,
    // As ISSUED (TECH-AUDIT-LOG S-16): the door list matches the ticket the
    // guest holds even after a table is renamed. Live names only for a ticket
    // with no snapshot.
    ...(t.issued_section != null || t.issued_table_label != null
      ? {
        seat: t.issued_section != null ? `${t.issued_section} ${t.issued_row}${t.issued_seat_number}` : null,
        table: t.issued_table_label || null,
      }
      : {
        seat: seat ? `${seat.section_key} ${seat.row_label}${seat.seat_number}` : null,
        table: table && !table.section_name ? table.label : null,
      }),
    tier: tier?.name || null,
    status: t.status,
    checkedIn: !!t.scanned_at,
    checkedInAt: t.scanned_at,
    // BRD §10 — one transfer, ever. Shown so the door can see the name on the
    // ticket is not the name that bought it, before the guest has to explain.
    transferred: t.transfer_count > 0 ? { from: t.transferred_from } : null,
  };
}

// ─── GET /events/:eventId/orders/:orderId/signature ─────────────────────────
/**
 * The signature the buyer drew (or typed) before paying for this order. The
 * route has already checked the caller owns the event; the lookup checks the
 * order is ON that event, so an order id from someone else's event is a 404,
 * not their buyer's signature.
 *
 * The SVG was rendered by the server from checked numbers or escaped text (see
 * signatureService), which is why the dashboard may show it as an image.
 */
async function orderSignature(req, res, next) {
  try {
    const { order, signature } = await signatures.forOrder(req.params.eventId, req.params.orderId);
    if (!order) {
      return sendFail(res, { status: 404, error: 'NOT_FOUND', message: 'That order is not on this event.' });
    }
    return sendOk(res, { orderId: order.id, signature });
  } catch (err) { return next(err); }
}

// ─── PATCH /events/:eventId/orders/:orderId/contact ─────────────────────────
/**
 * The organizer corrects the buyer's name, email or phone on one order
 * (2026-11-23; services/orderContactService.js says what it does and does not
 * touch). With `resend` and a changed email on a PAID order, the tickets go
 * to the new address — the buyer's copy only: named holders already have
 * their own and their addresses did not change.
 *
 * Audited, before and after: a changed email is a change of who holds the
 * tickets, and "who moved them, and from where" must have an answer.
 * Answers with the order as the list shows it, so the row updates in place.
 */
async function updateOrderContact(req, res, next) {
  try {
    const { eventId, orderId } = req.params;
    let result;
    try {
      result = await orderContact.updateContact(eventId, orderId, req.body);
    } catch (err) {
      if (err instanceof orderContact.OrderContactError) {
        return sendFail(res, { status: err.code === 'NOT_FOUND' ? 404 : 400, error: err.code, message: err.message });
      }
      throw err;
    }
    const { before, after, changed, ticketsUpdated } = result;
    const anything = changed.name || changed.email || changed.phone;

    let resent = false;
    if (anything) {
      await writeAudit(req, {
        action: 'order.contact_updated', targetType: 'order', targetId: orderId,
        payload: { eventId, before, after, changed, ticketsUpdated },
      });
    }
    if (anything && changed.email && after.email && req.body.resend === true && result.order.status === 'paid') {
      try {
        // Lazy: ticketController pulls in the email and QR stack.
        const sent = await require('./ticketController').sendTicketEmail(orderId, { holders: false });
        resent = sent?.sent !== false;
      } catch (err) {
        // The correction stands; the organizer is told the email did not go.
        logger.error({ err: err.message, orderId }, 'ticket re-send after contact edit failed');
      }
    }

    const { data, error } = await supabase.from('orders').select(ORDER_SELECT).eq('id', orderId).maybeSingle();
    if (error) throw new Error(error.message);
    return sendOk(res, {
      order: data ? shapeOrder(data) : null,
      changed,
      ticketsUpdated,
      resent,
      resendSkipped: anything && changed.email && req.body.resend === true && result.order.status !== 'paid',
    });
  } catch (err) { return next(err); }
}

module.exports = { orders, attendees, orderSignature, updateOrderContact };
