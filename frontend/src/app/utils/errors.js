/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Every error code the API can return, and what a person should do about it.
 *
 * Mirrors ERROR_STATUS in backend/utils/responseEnvelope.js. That table exists
 * so a controller returns a CODE and the status is looked up in one place; this
 * one exists so the UI switches on that code and the English is written in one
 * place.
 *
 * NEVER branch on `message`. The API's messages are prose meant for a person
 * and are free to change — a copy edit on the backend would silently break a
 * `if (message === 'Those seats are no longer available.')` and nothing would
 * fail until someone tried to buy a seat.
 *
 * `recovery` is the part that matters. An error that says only what went wrong
 * leaves the viewer to guess, and on a checkout page they guess "leave".
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * `tone` decides how it is rendered, and it is not the same question as the
 * HTTP status.
 *
 *   fatal   — the flow is over; offer the way back
 *   retry   — the same action may work if repeated
 *   fix     — the viewer can change something and continue
 *   waiting — nothing is wrong; something has not happened yet
 */
const E = (code, title, recovery, tone = 'fix') => [code, { code, title, recovery, tone }];

export const ERRORS = Object.freeze(Object.fromEntries([
  // ── Auth ──────────────────────────────────────────────────────────────────
  E('UNAUTHENTICATED', 'Please sign in',
    'You need an account to do that.', 'fatal'),
  E('INVALID_TOKEN', 'Your session expired',
    'Sign in again to pick up where you left off.', 'fatal'),
  E('SESSION_REVOKED', 'This session was ended',
    'It was signed out on another device, or by an administrator. Sign in again.', 'fatal'),
  // A 503, not a 401: you are still signed in, we just could not check it.
  E('SESSION_CHECK_FAILED', 'We could not check your session',
    'You are still signed in. Wait a moment and try again.', 'retry'),
  // The gate's database did not answer. Not a refusal: the scan is held and
  // checked again, so nobody is turned away by a busy server.
  E('SCAN_UNAVAILABLE', 'The check-in server is busy',
    'The scan is kept and checked again in a moment.', 'retry'),
  E('FORBIDDEN', 'Not allowed',
    'Your account does not have access to this.', 'fatal'),
  E('ACCOUNT_BANNED', 'This account is suspended',
    'Contact support if you think that is a mistake.', 'fatal'),
  E('ORGANIZER_BANNED', 'Your organizer account is suspended',
    'You can still see and settle what you owe, but nothing new can go on sale. Contact support.', 'fatal'),
  E('EMAIL_NOT_VERIFIED', 'Confirm your email first',
    'We have sent a 6-digit code to your inbox. Enter it to finish signing in.'),
  E('INVALID_CODE', 'That code is not right',
    'Check the latest email from us and type the six digits again.'),
  E('CODE_EXPIRED', 'That code has expired',
    'Codes last ten minutes. Send yourself a new one and use that instead.'),

  // ── Deleting your account (2026-12-04) ────────────────────────────────────
  E('WRONG_PASSWORD', 'That password is not right',
    'Type your current password again, or email yourself a code instead.'),
  E('NO_PASSWORD', 'This account has no password',
    'It signs in with Google. Email yourself a code to confirm it is you.'),
  E('CODE_COOLDOWN', 'A code is already on its way',
    'Check your inbox and spam folder. You can ask for another in a minute.', 'waiting'),
  E('EMAIL_NOT_SENT', 'We could not send the code',
    'Try again in a moment. Nothing about your account has changed.', 'retry'),
  E('VERIFICATION_REQUIRED', 'Confirm it is you again',
    'Confirmations last ten minutes. Enter your password or a new emailed code.'),
  E('HAS_UPCOMING_TICKETS', 'You have tickets for upcoming events',
    'They stay valid after deletion. Tick the box to go ahead, or keep your account.'),
  E('STAFF_ACCOUNT', 'This is an Eventsli team account',
    'Ask another admin to remove it. Team accounts cannot be deleted from here.', 'fatal'),
  E('ORGANIZER_ACCOUNT', 'This account runs an organizer profile',
    'It has sales and payouts attached. Contact support to close it.', 'fatal'),
  E('PARTNER_OWNER', 'You own a sponsor or vendor company',
    'Hand it to another team member, or contact support, before deleting your account.', 'fatal'),
  E('ACCOUNT_GONE', 'This account was already deleted',
    'There is nothing left to delete. Sign in with another account to continue.', 'fatal'),
  E('ACCOUNT_DELETED', 'This account was deleted',
    'Its owner or support deleted it, so there is nothing left to change here.', 'fatal'),

  // ── Eventsli AI ───────────────────────────────────────────────────────────
  // None of these used one of the organizer's daily drafts, and each says so
  // where it matters — that is the first thing somebody on a limit wonders.
  E('AI_DISABLED', 'AI drafts are not available right now',
    'Create the event step by step instead. Your description is kept so you can copy from it.', 'fatal'),
  E('AI_ORGANIZER_ONLY', 'AI drafts are for organizers',
    'Sign in with the organizer account that owns the event to use an AI draft.', 'fatal'),
  E('AI_QUOTA_EXHAUSTED', 'You have used today’s AI drafts',
    'Each organizer gets two a day. Set this one up step by step, or come back when the next one is available.', 'waiting'),
  E('AI_GENERATION_IN_PROGRESS', 'Your draft is still being written',
    'Wait a few seconds for it to finish. Pressing again will not make it faster.', 'waiting'),
  E('AI_GENERATION_DUPLICATE', 'That request was already answered',
    'Reload the page to see your draft, or press Generate draft again to write a new one.'),
  E('AI_UNAVAILABLE', 'We couldn’t write a draft',
    'Our AI services did not answer in time. This did not use any of your daily drafts. Try again.', 'retry'),
  E('AI_NOT_A_ROOM', 'That doesn’t describe a room',
    'Say how many guests, what kind of tables, and what else is in the room. This did not use any of your daily drafts.'),
  E('AI_NOT_A_MAP', 'That picture isn’t a seating map',
    'Try a floor plan or seating chart with the tables drawn on it. This did not use any of your daily drafts.'),
  E('AI_NOT_AN_EVENT', 'We couldn’t find an event in that image',
    'Try a poster or flyer that shows the event’s name and date, or describe the event instead. This did not use any of your daily drafts.'),

  // ── Events ────────────────────────────────────────────────────────────────
  E('EVENT_NOT_FOUND', 'Event not found',
    'The link may be wrong, or the event may no longer be listed.', 'fatal'),
  E('EVENT_NOT_PUBLISHED', 'Not on sale yet',
    'This event has not been published. Check back soon.', 'waiting'),
  E('EVENT_CANCELLED', 'This event was cancelled',
    'If you already have tickets, the organizer will be in touch about a refund.', 'fatal'),
  E('EVENT_SUSPENDED', 'This event is unavailable',
    'It has been temporarily removed from sale.', 'fatal'),
  // Both audiences meet this one — an organizer submitting an event and a buyer
  // at checkout (BRD §21) — so it names neither.
  E('TERMS_NOT_ACCEPTED', 'Accept the terms first',
    'Read and accept the terms, then try again.'),
  // The content rule (2026-12-04). The API's message is the one shown; these
  // are the fallbacks.
  E('CONTENT_NOT_DECLARED', 'Answer the content question',
    'Confirm the event follows the Eventsli content guidelines, then try again.'),
  E('CONTENT_NOT_ALLOWED', 'This event can’t be on Eventsli',
    'Eventsli doesn’t carry events built around alcohol, gambling, adult content or drugs.'),
  // The checkout signature (2026-11-15). The API's own message says what was
  // wrong with the drawing; these are the fallbacks.
  E('SIGNATURE_REQUIRED', 'Sign to continue',
    'Draw your signature, or type your name, then try again.'),
  E('SIGNATURE_INVALID', 'Sign again',
    'That signature could not be used. Clear it and draw your full signature.'),

  // ── Inventory ─────────────────────────────────────────────────────────────
  // The seat-map codes are the ones a buyer meets most, and every one of them
  // means the same thing to them — "not yours" — so each says what to do next
  // rather than which internal state it was in.
  E('SEAT_UNAVAILABLE', 'Someone got there first',
    'One or more of those seats was taken while you were choosing. Pick again.', 'retry'),
  E('TABLE_UNAVAILABLE', 'That table is taken',
    'Choose another table, or pick individual seats.', 'retry'),
  E('TABLE_PARTIALLY_SOLD', 'That table is no longer available whole',
    'Some of its seats are already taken. You can still book the seats that are left.', 'retry'),
  // A private event (2026-11-22). The page shows its own password gate; these
  // are for anything else that meets the refusal.
  E('EVENT_PRIVATE', 'This event is private',
    'Open the event page and enter the password the organizer gave you.'),
  E('EVENT_PASSWORD_INVALID', 'That did not work',
    'Check the password with the organizer and try again.', 'retry'),
  E('TABLE_PASSWORD_REQUIRED', 'This table is private',
    'Enter the password the organizer gave you.'),
  E('TABLE_PASSWORD_INVALID', 'That did not work',
    'Check the password with the organizer and try again.', 'retry'),
  E('TIER_SOLD_OUT', 'Sold out',
    'That ticket type has gone. Try another.'),
  // An add-on's stock ran out (2026-11-17). The tickets are still held; only
  // the extra is gone, so the message says so rather than "sold out" alone.
  E('ADDON_SOLD_OUT', 'That extra is gone',
    'Someone took the last one. Your tickets are still held — carry on without it, or choose fewer.'),
  // The seats carry no price — an unfinished seat map, not a free event. The
  // buyer is told what is true for them and nothing about the organizer's
  // configuration: "this event has no prices set" invites them to keep trying
  // and tells a stranger the event is broken.
  E('SEAT_NOT_PRICED', 'Not on sale yet',
    'These seats have not been put on sale. Try again shortly, or contact the organizer.'),
  E('PURCHASE_LIMIT_EXCEEDED', 'Too many tickets',
    'This event or ticket type limits how many one order can hold. Reduce your selection.'),
  E('RESERVATION_EXPIRED', 'Your hold expired',
    'Seats are held for 35 minutes. Yours went back on sale — choose again.', 'fatal'),
  E('RESERVATION_NOT_FOUND', 'We lost track of that hold',
    'Start again from the seat map.', 'fatal'),

  // ── Payments ──────────────────────────────────────────────────────────────
  // Three of these are the organizer's Stripe state, not the buyer's problem,
  // and they are the reason a code table beats a generic "payment failed": each
  // has a different person who can fix it.
  E('PAYMENT_REQUIRED', 'Payment did not complete',
    'Nothing was charged. Try again, or use a different card.', 'retry'),
  E('STRIPE_NOT_CONNECTED', 'This organizer cannot take payment yet',
    'They have not finished connecting their payout account. Tickets go on sale once they do.', 'waiting'),
  E('STRIPE_NOT_ACTIVE', 'Payouts are not enabled for this organizer',
    'Stripe still needs information from them before they can be paid.', 'waiting'),
  E('STRIPE_NOT_CONFIGURED', 'Card payments are switched off',
    'This is a configuration on our side, not yours. Please try again shortly.', 'waiting'),
  E('CARD_NOT_AVAILABLE', 'Card payments are not available in your country',
    'Add a payment method of your own — bank transfer, cash, mobile money — and confirm each payment when it arrives.'),
  E('TICKETS_NOT_SOLD_ONLINE', 'Tickets are not sold online for this event',
    'Contact the organizer to buy. Their details are on the event page.', 'fatal'),
  E('PRICE_CHANGED', 'The total has changed',
    'Nothing was charged. Check the new total, then continue to payment.'),
  E('CURRENCY_LOCKED_AFTER_SALE', 'The currency cannot change',
    'Tickets have already sold, so this event has to stay in the currency they were sold in.'),
  E('SCANNER_LOCKED', 'Scanning is locked for this event',
    'An overdue commission invoice locked the gate. It reopens the moment the invoice is settled.'),

  // ── Tickets ───────────────────────────────────────────────────────────────
  E('TICKET_NOT_FOUND', 'Ticket not found',
    'Check the link, or have it sent to your email again.'),
  E('TRANSFER_DISABLED', 'Transfers are off for this event',
    'The organizer has disabled passing tickets on.', 'fatal'),
  E('ALREADY_TRANSFERRED', 'This ticket was already transferred',
    'A ticket can only be passed on once.', 'fatal'),

  // ── Offline payments ─────────────────────────────────────────────────────
  E('RECEIPT_REQUIRED', 'Upload your receipt first',
    'The organizer needs a photo or screenshot of your payment before you finish.'),

  // ── Catalogue ─────────────────────────────────────────────────────────────
  E('DUPLICATE_TIER', 'That name is taken',
    'Another ticket type on this event already uses it.'),
  E('DUPLICATE_CATEGORY', 'That name is taken',
    'Another table category on this event already uses it.'),
  E('TIER_IN_USE', 'Seats are priced by this',
    'Deleting it would leave those seats costing nothing. Move them to another ticket type first.'),
  E('TIER_HAS_SALES', 'Tickets have already sold on this',
    'It cannot be removed. Deactivate it instead if you want to stop selling it.'),
  E('BELOW_SOLD', 'That is fewer than have sold',
    'The quantity cannot go below the number already bought.'),

  // ── The role ladder (BRD §19) ─────────────────────────────────────────────
  // Refusals a reviewer has to be able to read as a REASON. A 403 toast here
  // reads as a broken screen; these read as the rule they are.
  E('SELF_ACTION', 'You cannot do that to your own account',
    'Ask another administrator.', 'fatal'),
  E('LAST_SUPER_ADMIN', 'This is the last super admin',
    'Promote someone else first, or the platform would be left with nobody able to administer it.'),

  // ── The organizer journey ─────────────────────────────────────────────────
  E('TOKEN_EXPIRED', 'This activation link has expired',
    'Send yourself a new one — the newest email is the one that works.'),
  E('ALREADY_VERIFIED', 'Your account is already active',
    'Sign in with your email and password to continue.', 'fatal'),
  E('ORGANIZER_SETUP_REQUIRED', 'Set up your organization first',
    'Add your organization name, brand and description on the dashboard, then create your event.'),
  E('PAYMENT_METHOD_REQUIRED', 'Add a way to get paid first',
    'A ticketed event needs Stripe or a manual payment method before it can go on sale. Set one up under Payment methods.'),
  E('PAYMENT_METHOD_UNAVAILABLE', 'That payment option is not set up',
    'Connect Stripe or add a manual payment method first, then choose it for this event.'),
  E('EVENT_ARCHIVED', 'This event is archived',
    'Restore it first to make changes.'),
  E('CANCELLATION_PENDING', 'A cancellation request is already open',
    'Eventsli is reviewing it. You will get an email with the decision.', 'waiting'),
  // The seat map was saved from another tab or device after this copy was
  // opened (TECH-AUDIT-LOG S-03). Saving over it would delete that work.
  E('MAP_STALE', 'This map was changed somewhere else',
    'Someone saved it from another tab or device after you opened it. Reload the map, then make your change again.'),

  // ── Media ─────────────────────────────────────────────────────────────────
  E('UNSUPPORTED_MEDIA_TYPE', 'That file type will not work',
    'Upload a JPEG, PNG or WebP image.'),
  E('STORAGE_NOT_CONFIGURED', 'Image uploads are unavailable',
    'This is a configuration on our side. Your event is saved — add the image later.', 'waiting'),

  // ── Switched off on this platform ─────────────────────────────────────────
  // Card payments or Google sign-in not turned on. It used to arrive as
  // PAYMENT_REQUIRED and tell the person to try another card.
  E('FEATURE_DISABLED', 'Not available yet',
    'This is switched off on Eventsli for now. Nothing was charged or changed — try again later or use another way in.', 'waiting'),

  // ── Invoices ──────────────────────────────────────────────────────────────
  E('BILLING_DETAILS_INCOMPLETE', 'Billing details are missing',
    'An invoice needs complete legal and tax details for Eventsli and for the organizer. Nothing was issued — fill them in, then try again.'),

  // ── Generic ───────────────────────────────────────────────────────────────
  E('VALIDATION_ERROR', 'Check the details',
    'Something in the form needs fixing.'),
  E('RATE_LIMITED', 'Too many attempts',
    'Wait a moment before trying again.', 'retry'),
  // Book a demo (2026-11-19).
  E('DEMO_SLOT_TAKEN', 'That time was just taken',
    'Someone booked it a moment ago, or it is no longer open. Pick another time — nothing was booked.', 'retry'),
  // Sponsorships (2026-11-20).
  E('SPONSORSHIP_WRONG_STAGE', 'Not at this stage of the deal',
    'The sponsorship has moved on since this page loaded. Reload it to see where it stands now.', 'fix'),
  E('SPONSORSHIP_SOLD_OUT', 'That package is fully taken',
    'Another sponsor signed for the last place in this package. Ask the organizer about another package.', 'fatal'),
  E('SPONSORSHIP_PROPOSAL_EXPIRED', 'This proposal has expired',
    'Its reply-by date has passed. Ask the organizer to send it again — nothing was signed.', 'fatal'),
  E('SPONSORSHIP_ALREADY_PAID', 'Already paid',
    'This payment is already recorded. Reload the page to see the up-to-date balance.', 'fix'),
  E('SPONSORSHIP_PAYMENT_PENDING', 'Your payment is going through',
    'A card payment for this is already being processed. Refresh the page in a minute before trying again.', 'waiting'),
  // Vendors (2026-11-20).
  E('VENDOR_WRONG_STAGE', 'Not at this stage of the application',
    'The application has moved on since this page loaded. Reload it to see where it stands now.', 'fix'),
  E('VENDOR_SOLD_OUT', 'That space is fully booked',
    'Another vendor accepted the last space of this type. Ask the organizer about another space.', 'fatal'),
  E('VENDOR_OFFER_EXPIRED', 'This offer has expired',
    'Its reply-by date has passed. Ask the organizer to send it again — nothing was signed.', 'fatal'),
  E('VENDOR_ALREADY_PAID', 'Already paid',
    'The booth fee is already recorded. Reload the page to see the booking as it is now.', 'fix'),
  E('VENDOR_PAYMENT_PENDING', 'Your payment is going through',
    'A card payment for this booth is already being processed. Refresh the page in a minute before trying again.', 'waiting'),
  E('VENDOR_BOOTH_TAKEN', 'That booth is taken',
    'Another vendor already has an offer for, or has booked, that booth. Choose a different booth on the floor plan.', 'retry'),
  E('VENDOR_HOLD_EXPIRED', 'Your booth was released',
    'It was held for you for a limited time, and that time ran out. Nothing was charged — choose the booth again to start over.', 'fatal'),
  E('VENDOR_APPLICATIONS_CLOSED', 'Applications have closed',
    'The organizer is no longer taking vendor applications for this event. Contact them directly if you still want a space.', 'fatal'),
  E('CONFLICT', 'That cannot be done right now',
    'Something changed while you were working. Reload and try again.', 'retry'),
  E('NOT_FOUND', 'Not found',
    'It may have been removed, or the link may be wrong.', 'fatal'),
  E('INTERNAL_ERROR', 'Something went wrong on our side',
    'Not your doing, and nothing was changed. Please try again in a moment.', 'retry'),
  E('NETWORK', 'Could not reach the server',
    'Check your connection and try again.', 'retry'),
]));

/**
 * Resolves any thrown value into something renderable.
 *
 * An UNMAPPED code falls back to the server's own message and logs a warning
 * rather than passing silently. A code this table has never heard of is either
 * a backend that moved ahead of the frontend or a typo in a controller, and
 * both need to be loud — a silent fallback is how a code stays unmapped for
 * months.
 */
export function describeError(err) {
  const code = err?.code;
  const known = code && ERRORS[code];
  // A CONFLICT is the API's catch-all refusal, and its own sentence says WHICH
  // rule — "You chose to pay the organizer… cancel that reservation first".
  // The generic "something changed, reload" hid that (2026-11-24, a buyer's
  // card payment refused with no reason on screen).
  if (known && code === 'CONFLICT' && err?.message && !/^Request failed/.test(err.message)) {
    return { ...known, recovery: err.message };
  }
  if (known) return known;

  if (code && code !== 'ERROR' && process.env.NODE_ENV !== 'production') {
    console.warn(`[errors] Unmapped API error code "${code}". Add it to utils/errors.js.`);
  }

  return {
    code: code || 'ERROR',
    title: 'Something went wrong',
    recovery: err?.message || 'Please try again.',
    tone: 'retry',
  };
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The same thing, for an ERROR BOUNDARY — where `err.message` may not be shown.
 *
 * `describeError` falls back to `err.message`, and for an API failure that is
 * exactly right: the server wrote that sentence for a person to read, and it
 * names the field or the rule.
 *
 * An error boundary catches a different animal. Whatever a component throws
 * during render arrives here too — a TypeError, a parse failure, anything a
 * dependency throws — and its `message` was written for a developer. Next
 * redacts that for errors thrown on the SERVER and hands over a `digest`
 * instead, but an error thrown while rendering on the CLIENT reaches the
 * boundary with its original message intact. So `{recovery}` on an error page
 * could render "Cannot read properties of undefined (reading 'tiers')", or a
 * module path, or whatever a driver put in a connection failure.
 *
 * The rule here is therefore the inverse of `describeError`'s: a message is
 * shown only when the CODE IS ONE WE MAPPED, because that sentence is one this
 * repo wrote. Anything else gets fixed wording and the digest, which is the
 * part that actually leads somewhere — it ties the screen to a line in the
 * server log without putting the log on the screen.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function describeBoundaryError(err) {
  const code = err?.code;
  const known = code && ERRORS[code];
  if (known) return known;

  return Object.freeze({
    code: 'ERROR',
    title: 'Something went wrong',
    // Deliberately not `err.message`. See above.
    recovery: 'This part of the page could not load. Trying again usually works.',
    tone: 'retry',
  });
}

/** True for the codes that mean the seat selection itself has to be redone. */
/**
 * The sentence to show for a failure.
 *
 * The server's own message when there is one — it names the field, the number
 * or the rule ("Tickets have already sold, so purchaseMode can no longer change").
 * `describeError`'s recovery line is the fallback, for a network failure or a
 * response with nothing more specific to say. Showing only the recovery line
 * turned every one of those refusals into "Something in the form needs fixing."
 */
export function messageFor(err) {
  const { recovery } = describeError(err);
  const text = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!text || err?.code === 'NETWORK' || text === err?.code) return recovery;
  return text;
}

export function isSelectionLost(code) {
  return ['SEAT_UNAVAILABLE', 'TABLE_UNAVAILABLE', 'TABLE_PARTIALLY_SOLD',
    // The general-admission equivalent: the seats were never named, but the
    // allocation ran out between choosing and holding, so what is on screen is
    // just as stale as a taken seat.
    'TIER_SOLD_OUT', 'TIER_NOT_ON_SALE',
    'RESERVATION_EXPIRED', 'RESERVATION_NOT_FOUND'].includes(code);
}

/** True when the blocker is the organizer's Stripe setup, not the buyer. */
export function isOrganizerPayoutProblem(code) {
  return ['STRIPE_NOT_CONNECTED', 'STRIPE_NOT_ACTIVE', 'STRIPE_NOT_CONFIGURED', 'CARD_NOT_AVAILABLE'].includes(code);
}
