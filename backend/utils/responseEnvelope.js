/**
 * One response shape for the whole API.
 *
 *   success → { success: true,  data, meta?, pagination? }
 *   failure → { success: false, error, message, meta? }
 *
 * The alternative — every controller inventing its own shape — means the
 * frontend needs a special case per endpoint, and the special cases are
 * discovered one production bug at a time.
 */

function sendOk(res, data, { status = 200, meta, pagination } = {}) {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  if (pagination) body.pagination = pagination;
  return res.status(status).json(body);
}

function sendFail(res, { status = 400, error = 'ERROR', message, meta } = {}) {
  const body = { success: false, error, message: message || error };
  if (meta) body.meta = meta;
  return res.status(status).json(body);
}

/**
 * Error code → HTTP status.
 *
 * Controllers and RPCs return a CODE; the status is looked up here. That keeps
 * the two from drifting — the same failure can't be a 400 on one route and a
 * 409 on another, and the frontend can switch on a stable string instead of
 * parsing an English sentence.
 *
 * Only codes something actually sends. EVENT_ENDED, ORPHAN_SEAT,
 * INVOICE_OVERDUE and ALREADY_SCANNED were listed with copy written for them
 * and were never emitted by any controller or SQL function (the gate reports a
 * duplicate scan as a result, not an error). The frontend's error map is held
 * to this list by a parity test, so a code comes back here the day it is sent.
 */
const ERROR_STATUS = {
  // auth
  UNAUTHENTICATED: 401,
  INVALID_TOKEN: 401,
  SESSION_REVOKED: 401,
  // The session lookup itself failed. NOT a 401: the session may be perfectly
  // live, and a 401 is what makes a client sign somebody out (middleware/auth.js).
  SESSION_CHECK_FAILED: 503,
  // The scan could not be decided because the database did not answer. A
  // retryable 503, never a 200 "error": both door clients then hold the scan
  // (or decide it offline) instead of showing it as settled.
  SCAN_UNAVAILABLE: 503,
  FORBIDDEN: 403,
  ACCOUNT_BANNED: 403,
  ORGANIZER_BANNED: 403,
  EMAIL_NOT_VERIFIED: 403,        // the right password, an unconfirmed address
  INVALID_CODE: 400,
  CODE_EXPIRED: 410,

  // Deleting your own account (2026-12-04): proving it is you first, then
  // the refusals from delete_user_account (utils/accountDeletion.js).
  WRONG_PASSWORD: 400,            // not 401: a 401 signs the app out
  NO_PASSWORD: 400,               // a Google-only account: use the emailed code
  CODE_COOLDOWN: 429,
  EMAIL_NOT_SENT: 503,
  VERIFICATION_REQUIRED: 403,
  HAS_UPCOMING_TICKETS: 409,
  STAFF_ACCOUNT: 409,
  ORGANIZER_ACCOUNT: 409,
  PARTNER_OWNER: 409,
  ACCOUNT_GONE: 404,
  ACCOUNT_DELETED: 409,           // admin: a deleted account has nothing left to change

  // events
  EVENT_NOT_FOUND: 404,
  EVENT_NOT_PUBLISHED: 403,
  EVENT_CANCELLED: 410,
  EVENT_SUSPENDED: 403,
  // A private event (2026-11-22): its password first, then the page.
  EVENT_PRIVATE: 403,
  EVENT_PASSWORD_INVALID: 403,
  TERMS_NOT_ACCEPTED: 403,        // BRD §21
  // The content rule (2026-12-04): no alcohol-centred, gambling, adult or drug
  // events on Eventsli. NOT_DECLARED asks the organizer to answer the content
  // question; NOT_ALLOWED is the answer "yes", which cannot be published.
  CONTENT_NOT_DECLARED: 403,
  CONTENT_NOT_ALLOWED: 422,
  SIGNATURE_REQUIRED: 400,        // the checkout signature (2026-11-15)
  SIGNATURE_INVALID: 400,

  // inventory
  SEAT_UNAVAILABLE: 409,
  TABLE_UNAVAILABLE: 409,
  TABLE_PARTIALLY_SOLD: 409,      // BRD §25 — full-table option has closed
  TABLE_PASSWORD_REQUIRED: 403,   // BRD §27
  TABLE_PASSWORD_INVALID: 403,
  TIER_SOLD_OUT: 409,
  // An add-on's stock ran out (2026-11-17); the tickets are still held.
  ADDON_SOLD_OUT: 409,
  // A seat with no ticket type and no override resolves to no price at all,
  // which `seat_price_cents` used to read as free. 409, not 400: the request
  // is well formed and the seat is real — what is wrong is the state of the
  // event, and it may well be right ten minutes from now.
  SEAT_NOT_PRICED: 409,
  PURCHASE_LIMIT_EXCEEDED: 400,   // BRD §11
  RESERVATION_EXPIRED: 410,
  RESERVATION_NOT_FOUND: 404,

  // payments
  PAYMENT_REQUIRED: 402,
  STRIPE_NOT_CONNECTED: 403,
  STRIPE_NOT_ACTIVE: 403,
  STRIPE_NOT_CONFIGURED: 503,
  // Card checkout is not on for the organizer's country: Stripe does not
  // operate there, or a super admin has not switched it on (utils/markets.js).
  // They sell with their own payment methods instead.
  CARD_NOT_AVAILABLE: 403,
  // No online way to pay for this event (services/purchasability.js): a hold
  // is refused rather than leading to a checkout that cannot take payment.
  TICKETS_NOT_SOLD_ONLINE: 403,
  CURRENCY_LOCKED_AFTER_SALE: 409,
  // The checkout total moved after the buyer's page loaded (2026-12-05).
  PRICE_CHANGED: 409,
  SCANNER_LOCKED: 403,

  // tickets
  TICKET_NOT_FOUND: 404,
  TRANSFER_DISABLED: 403,         // BRD §10
  ALREADY_TRANSFERRED: 409,       // BRD §10 — one transfer only

  // offline payments: the organizer requires a receipt before "I've sent it" (2026-11-24)
  RECEIPT_REQUIRED: 422,

  // media
  UNSUPPORTED_MEDIA_TYPE: 415,
  STORAGE_NOT_CONFIGURED: 503,

  // A capability switched off on this platform — card payments, Google
  // sign-in. These were sent as PAYMENT_REQUIRED, whose copy tells a person to
  // try another card: advice that cannot help when payments are simply off.
  FEATURE_DISABLED: 503,

  // ── Codes that were being emitted WITHOUT being listed here ───────────────
  // Every one of these was passed straight to sendFail with a literal status,
  // so it never consulted this table — and the frontend's error map, which is
  // generated from this table, had no entry for any of them. They reached a
  // person as "something went wrong", which is the exact failure the table
  // exists to prevent. Found by enumerating the codes in source and diffing.
  //
  // Catalogue, not selling: a tier or category the organizer is editing.
  DUPLICATE_TIER: 409,
  DUPLICATE_CATEGORY: 409,
  TIER_IN_USE: 409,        // seats are priced by it — deleting reprices them to 0
  TIER_HAS_SALES: 409,
  BELOW_SOLD: 409,         // a quantity below what has already sold

  // The role ladder (BRD §19). Both are refusals a reviewer must be able to
  // read as a reason rather than as a failure.
  SELF_ACTION: 409,        // nobody acts on themselves
  LAST_SUPER_ADMIN: 409,   // the platform would become unadministrable

  // The organizer journey: activation by link, setup, payments, archive and
  // cancellation requests.
  TOKEN_EXPIRED: 400,              // an activation link past its time, or replaced
  ALREADY_VERIFIED: 409,           // the link was already used; sign in instead
  ORGANIZER_SETUP_REQUIRED: 403,   // organization details before the first event
  PAYMENT_METHOD_REQUIRED: 409,    // a ticketed event with no way to take money
  PAYMENT_METHOD_UNAVAILABLE: 400, // choosing a channel the account has not set up
  EVENT_ARCHIVED: 409,             // restore it before changing it
  CANCELLATION_PENDING: 409,       // one open request per event
  // The seat map was saved from another tab or device after this copy was
  // opened (save_venue_map's version check). Reload, then make the change again.
  MAP_STALE: 409,

  // Eventsli AI (routes/aiRoutes.js). None of these spends an organizer's
  // daily allowance: a draft only counts once one is actually returned.
  AI_DISABLED: 503,                // switched off, no provider key, or the platform's daily cap
  AI_ORGANIZER_ONLY: 403,          // an admin would be spending an organizer's allowance (D-014)
  AI_QUOTA_EXHAUSTED: 429,         // two drafts in the last 24 hours; meta.nextAvailableAt
  AI_GENERATION_IN_PROGRESS: 409,  // the same request is still being answered
  AI_GENERATION_DUPLICATE: 409,    // that request was already answered once
  AI_UNAVAILABLE: 503,             // every provider failed; nothing was counted
  AI_NOT_AN_EVENT: 422,            // the poster image shows no event; nothing was counted
  AI_NOT_A_ROOM: 422,              // the seating description is not about a room; nothing was counted
  AI_NOT_A_MAP: 422,               // the uploaded picture is not a seating map; nothing was counted

  // app.js's catch-all. A client can receive it, so it needs a sentence.
  INTERNAL_ERROR: 500,

  // invoices (20261123110000): Eventsli's or the organizer's legal/tax
  // details are incomplete, so no invoice was issued. meta lists the fields.
  BILLING_DETAILS_INCOMPLETE: 422,

  // Book a demo (2026-11-19): the time was taken between choosing it and
  // pressing Book, or is no longer open. The page goes back to the times.
  DEMO_SLOT_TAKEN: 409,

  // Sponsorships (20261202090000). Every one is a state the deal is in, said
  // in words the organizer or the sponsor can act on.
  SPONSORSHIP_WRONG_STAGE: 409,       // e.g. paying before signing, editing a signed contact
  SPONSORSHIP_SOLD_OUT: 409,          // the package's last slot was signed by another brand
  SPONSORSHIP_PROPOSAL_EXPIRED: 410,  // past the reply-by date; the organizer re-sends it
  SPONSORSHIP_ALREADY_PAID: 409,      // that instalment is recorded as paid
  SPONSORSHIP_PAYMENT_PENDING: 409,   // a card payment is going through; wait for it

  // Vendors (20261203090000).
  VENDOR_WRONG_STAGE: 409,          // e.g. paying before accepting, editing an accepted contact
  VENDOR_SOLD_OUT: 409,             // the last booth of that type was accepted by another vendor
  VENDOR_OFFER_EXPIRED: 410,        // past the reply-by date; the organizer re-sends it
  VENDOR_ALREADY_PAID: 409,         // the booth fee is recorded
  VENDOR_PAYMENT_PENDING: 409,      // a card payment is going through; wait for it
  VENDOR_APPLICATIONS_CLOSED: 409,
  VENDOR_BOOTH_TAKEN: 409,          // that booth on the floor plan is offered to or booked by another vendor  // the program is past its application deadline
  VENDOR_HOLD_EXPIRED: 410,         // a reserved booth's hold ran out (20261204090000); choose it again

  // generic
  VALIDATION_ERROR: 400,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  NOT_FOUND: 404,
};

module.exports = { sendOk, sendFail, ERROR_STATUS };
