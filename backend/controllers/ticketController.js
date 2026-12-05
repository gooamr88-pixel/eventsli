const { supabase } = require('../config/supabase');
const { addressLine, addressParts } = require('../utils/venueAddress');
const tickets = require('../services/ticketService');
const access = require('../services/accessTokens');
const email = require('../services/emailService');
const { sendOk, sendFail, ERROR_STATUS } = require('../utils/responseEnvelope');
const QRCode = require('qrcode');
const logger = require('../utils/logger');
const { resendDecision, maskEmail } = require('../utils/ticketResend');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Getting a buyer to their tickets.
 *
 * Three ways in, and each one PROVES something:
 *
 *   GET /tickets            a session — you are the account that bought them
 *   GET /t/:token           a signed order token — it was emailed to you
 *   GET /public/checkout/…  a Stripe session id, briefly — you just paid
 *
 * The third is the weak one and is deliberately time-boxed: a Stripe session id
 * travels in the URL bar, browser history and `Referer` headers, so it buys a
 * short window right after payment and nothing after that. Long enough for the
 * success page to work and a refresh to survive; short enough that the id in
 * someone's history is not a ticket.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// The window in which a Stripe session id alone will still yield QR codes.
const SESSION_TICKET_WINDOW_MINUTES = 30;

const asFailure = (res, err) => sendFail(res, {
  status: ERROR_STATUS[err.code] || 400, error: err.code, message: err.message,
});

// ─── GET /tickets ───────────────────────────────────────────────────────────
/**
 * Every ticket the signed-in buyer owns.
 *
 * Matched on the account AND on the email they used as a guest, so tickets
 * bought before signing up still appear once they register with that address.
 * Without that, a guest who later creates an account sees an empty list and
 * assumes their purchase vanished.
 */
/** The event as My tickets reads it. */
function eventCard(ev) {
  if (!ev) return null;
  return {
    id: ev.id,
    title: ev.title,
    slug: ev.slug,
    startsAt: ev.starts_at,
    // My tickets splits Upcoming from Past on the END of the event, because a
    // show that started an hour ago has not happened yet to somebody standing
    // outside it — and that is exactly when they need the QR code. Without
    // this the split silently fell back to the start time and filed the
    // ticket under Past while the doors were open.
    endsAt: ev.ends_at,
    // Without it, My tickets printed a Toronto show in the reader's own zone.
    timezone: ev.timezone,
    venue: ev.venue_name,
    city: ev.city || null,
    // The attendee app draws each ticket on its event's artwork.
    coverUrl: ev.cover_url || null,
    // What kind of event: the app ranks what it shows by the kinds people book (2026-12-05).
    category: ev.category || null,
    // BRD §17 — a cancelled event keeps its tickets and says so.
    cancelled: ev.status === 'cancelled',
  };
}

async function mine(req, res, next) {
  try {
    /**
     * THE EMAIL IS QUOTED, because this is the one `or()` in the codebase
     * building a filter out of a value rather than out of a literal.
     *
     * Inside a PostgREST `or(...)` a comma ends the condition and a parenthesis
     * nests one, so an address containing either stops being a value and
     * becomes syntax — and the failure mode of a broken `or()` is a filter that
     * matches more than it should, on a query whose whole job is to return one
     * person's orders. Every other `or()` here runs its input through
     * `safeSearch` first; this one could not, because an email has to match
     * EXACTLY rather than be stripped of punctuation.
     *
     * Double-quoting is PostgREST's own answer: the value is read as a literal,
     * and the embedded quote and backslash escapes keep a crafted address from
     * closing it early. A quoted local part (`"a,b"@example.com`) is rare but
     * legal, and rarity is not a security boundary.
     */
    const quoted = `"${String(req.user.email ?? '').replace(/["\\]/g, (c) => `\\${c}`)}"`;

    const { data: orders } = await supabase
      .from('orders')
      .select('id, currency, buyer_total_cents, quantity, created_at, paid_at, guest_email, events ( id, title, slug, starts_at, ends_at, timezone, venue_name, city, cover_url, category, status, allow_ticket_resend )')
      .eq('status', 'paid')
      .or(`user_id.eq.${req.user.id},guest_email.eq.${quoted}`)
      .order('created_at', { ascending: false })
      .limit(100);

    /**
     * ONE query for every order's tickets, not one per order.
     *
     * This loop used to call `forOrder` per order behind an
     * `eslint-disable no-await-in-loop`, so a buyer with a full page of orders
     * waited on up to a hundred sequential round trips to see a list they had
     * already been shown the totals for. The limit above bounds the set, which
     * is exactly what makes a single batched read the right shape.
     */
    const [ticketsByOrder, received] = await Promise.all([
      tickets.forOrders((orders || []).map((o) => o.id)),
      // Tickets somebody GAVE this person (T-016). The transfer email says
      // "it is in your account"; before this, it was not.
      tickets.receivedBy(req.user.email),
    ]);

    const out = [];
    const shown = new Set();
    for (const order of orders || []) {
      const list = ticketsByOrder.get(order.id) ?? [];
      list.forEach((t) => shown.add(t.id));
      out.push({
        orderId: order.id,
        event: eventCard(order.events),
        currency: order.currency,
        totalCents: order.buyer_total_cents,
        purchasedAt: order.paid_at || order.created_at,
        // The app's Resend page (2026-12-03): whether this event's organizer
        // lets tickets be emailed again, and where they would go — masked,
        // the address itself is the buyer's and already theirs.
        canResend: Boolean(order.guest_email) && order.events?.allow_ticket_resend !== false && order.events?.status !== 'cancelled',
        resendTo: maskEmail(order.guest_email),
        // Absent rather than empty is a real state — see `forOrders`.
        tickets: list,
      });
    }

    for (const gift of received) {
      // A ticket somebody sent to their own address is already listed, with its
      // code, under the order they bought.
      const list = gift.tickets.filter((t) => !shown.has(t.id));
      if (list.length === 0) continue;
      out.push({
        orderId: gift.orderId,
        // Theirs to use, not theirs to have paid for: no total, and the page
        // labels it as received.
        received: true,
        event: eventCard(gift.event),
        currency: null,
        totalCents: null,
        purchasedAt: gift.receivedAt,
        // A resend goes to the BUYER's address, not to whoever received a
        // ticket, so a received ticket is never resent from here.
        canResend: false,
        resendTo: null,
        tickets: list,
      });
    }
    return sendOk(res, out);
  } catch (err) { return next(err); }
}

// ─── GET /public/t/:token ───────────────────────────────────────────────────
/**
 * The emailed link. The token IS the proof — it was sent to the address that
 * bought the tickets and nowhere else.
 */
async function byToken(req, res, next) {
  try {
    const orderId = access.readOrderToken(req.params.token);
    if (!orderId) {
      return sendFail(res, {
        status: 401, error: 'INVALID_TOKEN',
        message: 'That link is not valid any more. Check your email for a newer one.',
      });
    }
    return sendOk(res, await orderPayload(orderId));
  } catch (err) {
    if (err.code) return asFailure(res, err);
    return next(err);
  }
}

// ─── GET /public/qr/:token.png ──────────────────────────────────────────────
/**
 * The QR image for one ticket, drawn HERE.
 *
 * The ticket email used to point its <img> at a public QR-generating service,
 * with the signed admission token in the query string:
 *
 *     https://api.qrserver.com/v1/create-qr-code/?data=<the ticket token>
 *
 * Which handed a third party the credential that opens the door, for every
 * ticket we have ever sold, in a form sitting in their access logs. The token
 * carries no expiry by design — it is valid until the event — so anyone reading
 * those logs could render the code and walk in ahead of the buyer.
 *
 * `qrcode` was already a dependency. It was simply never wired up.
 *
 * The signature is checked before anything is drawn, so this is not a general
 * "turn any string into a QR image" endpoint hosted on our domain — that would
 * be a phishing tool with our name on it.
 */
async function qrImage(req, res, next) {
  try {
    const token = String(req.params.token || '').replace(/\.png$/i, '');
    const claims = tickets.decodeQrToken(token);
    if (!claims) {
      // A flat 404, not a 401: this is an <img> src, and the difference between
      // "forged" and "unknown" is not something to spell out to whoever asked.
      return res.status(404).end();
    }

    const png = await QRCode.toBuffer(token, {
      type: 'png',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 360,          // scanned off a phone at a dark door, often cracked
      color: { dark: '#111018', light: '#FFFFFF' },
    });

    res.set({
      'Content-Type': 'image/png',
      'Content-Length': png.length,
      // Never cached by a proxy: the URL contains the admission credential.
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'",
    });
    return res.end(png);
  } catch (err) { return next(err); }
}

// ─── POST /public/tickets/resend ────────────────────────────────────────────
/**
 * "I lost the email."
 *
 * Sends to the address ON THE ORDER, never to an address supplied in the
 * request — otherwise this endpoint mails anyone's tickets to anyone. The
 * caller must already know the buyer's address for it to do anything, and the
 * reply is identical either way so it cannot be used to test addresses.
 */
async function resend(req, res, next) {
  try {
    const addr = String(req.body.email || '').trim().toLowerCase();

    const { data: orders } = await supabase
      .from('orders')
      .select('id, guest_email, events ( id, title, slug, organizer_id, allow_ticket_resend )')
      .eq('status', 'paid')
      .eq('guest_email', addr)
      .order('created_at', { ascending: false })
      .limit(5);

    // The organizer's per-event switch (2026-12-03): an event that does not
    // allow it is skipped, silently — the reply below stays the same either
    // way, so it still says nothing about who bought what.
    for (const order of (orders || []).filter((o) => o.events?.allow_ticket_resend !== false)) {
      // eslint-disable-next-line no-await-in-loop
      await sendTicketEmail(order.id, { holders: false }).catch((e) =>
        logger.error({ err: e.message, orderId: order.id }, 'ticket resend failed'));
    }

    // A named holder (2026-11-19) finds THEIR tickets by their own address:
    // only the tickets in their name, never the rest of the order.
    const { data: held } = await supabase
      .from('tickets')
      .select('order_id, orders!inner ( status, guest_email ), events ( allow_ticket_resend )')
      .eq('attendee_email', addr)
      .eq('orders.status', 'paid')
      .order('created_at', { ascending: false })
      .limit(50);
    const heldOrders = [...new Set((held || [])
      .filter((t) => t.events?.allow_ticket_resend !== false)
      .filter((t) => String(t.orders?.guest_email || '').toLowerCase() !== addr)
      .map((t) => t.order_id))].slice(0, 5);
    for (const orderId of heldOrders) {
      // eslint-disable-next-line no-await-in-loop
      await sendHolderEmails(orderId, { only: addr }).catch((e) =>
        logger.error({ err: e.message, orderId }, 'holder ticket resend failed'));
    }

    return sendOk(res, {
      sent: true,
      message: 'If that email has tickets, they are on their way.',
    });
  } catch (err) { return next(err); }
}

// ─── POST /tickets/:orderId/resend ──────────────────────────────────────────
/**
 * The app's Resend page, signed in (2026-12-03): one order's tickets emailed
 * again, to the address ON THE ORDER — never to one in the request.
 *
 * Only the buyer's own order (bought on this account, or as a guest with this
 * account's verified address); anything else reads as not found, so the
 * route cannot be used to learn whose order an id is. Refused when the
 * event's organizer turned resends off, with a reason the app shows.
 */
async function resendOrder(req, res, next) {
  try {
    const { data: order } = await supabase
      .from('orders')
      .select('id, status, user_id, guest_email, events ( title, status, allow_ticket_resend )')
      .eq('id', req.params.orderId)
      .maybeSingle();

    // Theirs? Paid? Allowed by the organizer? Somewhere to send? (utils/ticketResend.js)
    const verdict = resendDecision(order, { id: req.user.id, email: req.user.email });
    if (!verdict.ok) return sendFail(res, { status: verdict.status, error: verdict.error, message: verdict.message });

    await sendTicketEmail(order.id, { holders: false });
    return sendOk(res, { sent: true, to: maskEmail(order.guest_email) });
  } catch (err) { return next(err); }
}

// ─── shared ─────────────────────────────────────────────────────────────────

async function orderPayload(orderId) {
  const { data: order } = await supabase
    .from('orders')
    .select('id, currency, buyer_total_cents, quantity, guest_email, created_at, paid_at, events ( id, title, slug, starts_at, ends_at, timezone, venue_name, venue_address, city, venue_address_line2, venue_region, venue_postal_code, venue_directions, status, organizer_id )')
    .eq('id', orderId)
    .maybeSingle();

  if (!order) {
    throw Object.assign(new Error('That order does not exist.'), { code: 'NOT_FOUND' });
  }

  return {
    orderId: order.id,
    event: order.events && {
      title: order.events.title,
      slug: order.events.slug,
      startsAt: order.events.starts_at,
      endsAt: order.events.ends_at,
      timezone: order.events.timezone,
      // The whole address — "Apt 4B" included — and how to find the door.
      venue: { name: order.events.venue_name, address: addressLine(order.events), directions: addressParts(order.events).directions },
      cancelled: order.events.status === 'cancelled',
    },
    // Who to contact, and their public page (2026-11-18). Null when unknown.
    organizer: order.events ? await require('../services/organizerProfileService').linkFor(order.events.organizer_id) : null,
    currency: order.currency,
    totalCents: order.buyer_total_cents,
    purchasedAt: order.paid_at || order.created_at,
    tickets: await tickets.forOrder(order.id),
  };
}

/**
 * Sends the tickets for one order.
 *
 * Lives here rather than in the checkout controller because three callers need
 * it — fulfilment, the resend endpoint, and any future admin re-send — and a
 * second copy would drift.
 */
/**
 * The order, its buyer's address and its organizer, as the ticket emails need
 * them. Null when the order is gone or has no address to send to.
 *
 * The event's DATE, ZONE and VENUE are selected for the email, not for this
 * function's own logic: the ticket email used to name the event and nothing
 * else, so a buyer searching their inbox a month later found a title and a QR.
 */
async function loadForEmail(orderId) {
  const { data: order } = await supabase
    .from('orders')
    .select(`id, currency, buyer_total_cents, guest_name, guest_email, user_id,
             events ( id, title, slug, organizer_id, starts_at, timezone, venue_name, venue_address, city, venue_address_line2, venue_region, venue_postal_code, venue_directions ),
             profiles!orders_user_id_fkey ( email )`)
    .eq('id', orderId)
    .maybeSingle();
  // `to` may be null: a free order can carry a name alone (owner, 2026-11-22),
  // and its holders who gave an email still get their own tickets.
  if (!order) return null;
  const to = order.guest_email || order.profiles?.email || null;

  // `display_name` as well as the email: the ticket says who is putting the
  // event on, which is who they will be dealing with at the door.
  const { data: org } = await supabase
    .from('organizers')
    .select('display_name, profiles!organizers_owner_user_id_fkey ( email )')
    .eq('id', order.events.organizer_id)
    .maybeSingle();
  return { order, to, org };
}

/**
 * Sends the tickets for one order: the buyer gets all of them; then, unless
 * `holders` is false (a resend the buyer asked for), each named holder with
 * an email of their own gets their own (2026-11-19).
 */
async function sendTicketEmail(orderId, { holders = true } = {}) {
  // The attendee app's "Your tickets are ready" — whether or not there is an
  // address to email. Keyed by order, so a resend never notifies twice;
  // best-effort, never throws.
  require('../services/attendeeNotifications').ticketsIssued(orderId);

  const loaded = await loadForEmail(orderId);
  if (!loaded) return { sent: false, reason: 'no_recipient' };
  const { order, to, org } = loaded;
  if (!to) {
    // No buyer address (a free order booked on a name alone): nothing to send
    // the buyer, but a holder who gave an email still gets their tickets.
    if (holders) {
      await sendHolderEmails(orderId, { loaded }).catch((e) =>
        logger.error({ err: e.message, orderId }, 'holder ticket emails failed'));
    }
    return { sent: false, reason: 'no_recipient' };
  }

  // The confirmation TEXT, beside the email. Keyed by order, so the resend
  // button or a retried webhook never texts twice; best-effort, never throws.
  require('../services/sms/notifications').ticketConfirmation(orderId);

  const result = await email.sendTickets({
    to,
    buyerName: order.guest_name,
    event: { ...order.events, organizerName: org?.display_name || null },
    tickets: await tickets.forOrder(orderId),
    order,
    // A durable way back to the tickets that does not depend on the buyer
    // keeping the tab open, and does not put a Stripe session id in a link.
    accessToken: access.issueOrderToken(orderId),
    // BRD §09 puts refunds between the organizer and the buyer, so a reply has
    // to reach someone who can actually answer.
    organizerEmail: org?.profiles?.email,
  });

  if (holders) {
    await sendHolderEmails(orderId, { loaded }).catch((e) =>
      logger.error({ err: e.message, orderId }, 'holder ticket emails failed'));
  }
  return result;
}

/**
 * Each named holder's own tickets, to their own address (2026-11-19). Only
 * their tickets — each carries its own QR — and no link to the whole order,
 * which would show everyone else's. A holder whose address is the buyer's is
 * skipped: the buyer already has every ticket. `only` limits it to one
 * address (a holder asking "Find my tickets").
 */
async function sendHolderEmails(orderId, { loaded = null, only = null } = {}) {
  const ctx = loaded || await loadForEmail(orderId);
  if (!ctx) return { sent: 0 };
  const { order, to, org } = ctx;
  const buyer = String(to || '').toLowerCase();

  const { data: named, error } = await supabase
    .from('tickets')
    .select('id, attendee_name, attendee_email')
    .eq('order_id', orderId)
    .eq('status', 'valid')
    .not('attendee_email', 'is', null);
  if (error) throw new Error(`holder tickets read failed: ${error.message}`);

  const byAddress = new Map();
  for (const t of named || []) {
    const addr = String(t.attendee_email).toLowerCase();
    if (addr === buyer || (only && addr !== only)) continue;
    const entry = byAddress.get(addr) || { name: t.attendee_name, ids: new Set() };
    entry.ids.add(t.id);
    byAddress.set(addr, entry);
  }
  if (byAddress.size === 0) return { sent: 0 };

  const all = await tickets.forOrder(orderId);
  let sent = 0;
  for (const [addr, { name, ids }] of byAddress) {
    const mine = all.filter((t) => ids.has(t.id));
    if (mine.length === 0) continue;
    // eslint-disable-next-line no-await-in-loop
    const r = await email.sendTickets({
      to: addr,
      buyerName: name,
      event: { ...order.events, organizerName: org?.display_name || null },
      tickets: mine,
      order,
      accessToken: null,
      organizerEmail: org?.profiles?.email,
      forHolder: { from: order.guest_name || null },
    });
    if (r?.sent) sent += 1;
  }
  return { sent };
}

module.exports = {
  mine, byToken, qrImage, resend, resendOrder, orderPayload, sendTicketEmail, sendHolderEmails,
  SESSION_TICKET_WINDOW_MINUTES,
};
