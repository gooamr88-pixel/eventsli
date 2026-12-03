/**
 * May THIS person have THIS order's tickets emailed again? (2026-12-03, the
 * app's Resend page.) The pure decision, so every case is tested without a
 * database (test/ticketResend.test.js); controllers/ticketController.resendOrder
 * loads the order and acts on the answer.
 *
 * The tickets always go to the address ON THE ORDER, never to one supplied by
 * the caller — so the questions are only "is it theirs", "is there anything
 * to send" and "did the event's organizer allow it".
 *
 *   order  { status, user_id, guest_email, events: { allow_ticket_resend } }
 *   user   { id, email } — from the session, never the request body
 *
 * Returns { ok: true } or { ok: false, status, error, message }.
 */
function resendDecision(order, user) {
  const mine = Boolean(order && user && (
    (order.user_id && order.user_id === user.id)
    || (order.guest_email && user.email && order.guest_email.trim().toLowerCase() === String(user.email).trim().toLowerCase())
  ));
  // Somebody else's order reads exactly like a missing one.
  if (!mine) return { ok: false, status: 404, error: 'NOT_FOUND', message: 'We could not find that order on your account.' };
  if (order.status !== 'paid') return { ok: false, status: 409, error: 'ORDER_NOT_PAID', message: 'This order has no tickets to send yet.' };
  // The organizer's per-event switch; anything but an explicit false allows it.
  if (order.events?.allow_ticket_resend === false) {
    return {
      ok: false, status: 403, error: 'RESEND_DISABLED',
      message: 'The organizer of this event sends tickets themselves. Your tickets are always in My Tickets in the app.',
    };
  }
  if (!order.guest_email) {
    return { ok: false, status: 409, error: 'NO_EMAIL', message: 'This order has no email address to send to. Your tickets are in My Tickets.' };
  }
  return { ok: true };
}

/** "fadi@gmail.com" → "fa••@gmail.com": enough to recognise, not to read off a screen. */
function maskEmail(addr) {
  const s = String(addr || '').trim();
  const at = s.indexOf('@');
  if (at < 1) return null;
  const name = s.slice(0, at);
  return `${name.slice(0, Math.min(2, name.length))}${'•'.repeat(Math.max(2, Math.min(6, name.length - 2)))}${s.slice(at)}`;
}

module.exports = { resendDecision, maskEmail };
