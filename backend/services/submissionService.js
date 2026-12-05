const { supabase } = require('../config/supabase');
const { addressFields } = require('../utils/venueAddress');
const {
  CHARGE_MODEL, EVENT_FEE_COLUMNS, feesFromEvent, priceSale,
} = require('../utils/fees');
const { stripeCostModel } = require('./feeService');
const { canReceivePayouts } = require('../utils/payouts');
const rules = require('./eventRules');
const terms = require('./termsService');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * SUBMITTING AN EVENT FOR REVIEW — the checks, and the preview of what is
 * being agreed to.
 *
 * TWO CALLERS, ONE ANSWER. `POST /events/:id/submit` refuses on the first
 * blocker; `GET /events/:id/submission-preview` lists every one of them, so the
 * confirmation dialog can say what is outstanding before the organizer presses
 * anything. Written twice, those two would drift, and the shape that takes is a
 * dialog saying "ready to submit" over a button the API then refuses.
 *
 * THE MONEY IS COMPUTED HERE, NOT IN THE BROWSER. The client's money helper has
 * no arithmetic in it at all, on purpose: a client that re-derives a total will
 * eventually disagree with the charge, and the version the organizer believes
 * is the one on their screen. So the dialog that says "you receive $43.12" is
 * shown a number that came out of `describeOrder` — the same function that
 * prices a real order — rather than one it worked out from percentages.
 *
 * THE PREVIEW IS PER TICKET TYPE, FOR A ONE-TICKET ORDER, and says so. The
 * fixed component of the payment fee mirrors Stripe's per-CHARGE cost, so it
 * lands once on an order however many seats it holds; quoting it per ticket on
 * a ten-seat order would overstate it ninefold. One ticket is the honest unit,
 * and the one an organizer can check against a price they already know.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Where the organizer stands on what an event depends on: is the organization
 * set up, can Stripe pay them, do they have a manual method. Read fresh — the
 * access context caches `canReceivePayouts` for seconds, and these decisions
 * must not be made on a stale answer.
 */
async function organizerReadiness(organizerId) {
  const [{ data: org, error }, { count, error: mErr }] = await Promise.all([
    supabase.from('organizers')
      .select('display_name, legal_name, description, country, policies_accepted_at, stripe_onboarding_complete, stripe_payouts_enabled')
      .eq('id', organizerId).maybeSingle(),
    supabase.from('organizer_payment_methods')
      .select('id', { count: 'exact', head: true })
      .eq('organizer_id', organizerId).eq('is_active', true),
  ]);
  if (error) throw new Error(error.message);
  if (mErr) throw new Error(mErr.message);
  // Required inside the function, not at the top: keeping the edge one-way at
  // load time costs nothing and this module is required from controllers.
  const { isSetupComplete } = require('../controllers/organizerController');
  // Card counts only where card checkout is switched on for their country;
  // everywhere else an organizer sells offline (utils/markets.js).
  const cardAvailable = org ? await require('./marketsService').cardEnabled(org.country) : false;
  return {
    setupComplete: isSetupComplete(org),
    cardAvailable,
    stripeReady: cardAvailable && canReceivePayouts(org),
    manualReady: (count || 0) > 0,
  };
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS EVENT NEEDS, answered by the API rather than by each screen.
 *
 * The organizer's dashboard used to show every section to everybody: a seating
 * map to someone running a free workshop, a Stripe setup step to someone
 * charging nothing. Each of those is a question the organizer has to work out
 * is not for them — and the system already knew.
 *
 * COMPUTED SERVER-SIDE, not in the browser, and that is the whole point. The
 * launch checklist, the sub-navigation, the submit guard and the API's own
 * refusals all branch on this. Worked out separately in each, they drift, and
 * the shape that takes is a checklist demanding a step the navigation does not
 * offer — which an organizer cannot resolve from the outside.
 *
 * `isFree` is DERIVED FROM THE PRICES, every time, never stored: a stored flag
 * and a price list drift apart, and only one of them is what the buyer is
 * charged. Whole-table prices count, because BRD §25 lets a table be bought as
 * a unit at its own price.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function eventSetup(event) {
  const [{ data: tiers }, { data: map }] = await Promise.all([
    supabase.from('ticket_tiers').select('price_cents').eq('event_id', event.id),
    supabase.from('venue_maps').select('id').eq('event_id', event.id).maybeSingle(),
  ]);

  let tables = [];
  if (map) {
    const { data } = await supabase.from('tables').select('price_cents').eq('venue_map_id', map.id);
    tables = data || [];
  }

  const isFree = rules.isFreeEvent(
    (tiers || []).map((t) => ({ priceCents: Number(t.price_cents) })),
    tables.map((t) => ({ priceCents: t.price_cents === null ? null : Number(t.price_cents) })),
  );

  return {
    isFree,
    needs: rules.eventNeeds({
      listingType: event.listing_type,
      admissionType: event.admission_type || 'reserved',
      isFree,
    }),
  };
}

/**
 * Seats on this event's map that resolve to NO price — no override, and no
 * ticket type attached.
 *
 * `tier_id` is the whole test. The foreign key is ON DELETE SET NULL, so a seat
 * whose ticket type was deleted ends up here too rather than pointing at a row
 * that is gone — which is precisely the case `tierController.remove` refuses to
 * create, and this is the other half of that guard.
 *
 * `head: true` — the count is the entire answer, and a map can hold thousands
 * of seats. Counting them is a cheap index read; fetching them is not.
 */
async function unpricedSeatCount(eventId) {
  const { count, error } = await supabase
    .from('seats')
    .select('id, venue_maps!inner ( event_id )', { count: 'exact', head: true })
    .eq('venue_maps.event_id', eventId)
    .is('price_override_cents', null)
    .is('tier_id', null);

  // Fails OPEN. This is a completeness check on the organizer's own work, not
  // a security boundary — `hold_seats` refuses the sale regardless — and a
  // submission that cannot be made because a count query timed out is worse
  // than one that goes to a human reviewer with an unpriced map.
  if (error) return 0;
  return count || 0;
}

/** The columns every check below reads. */
const SUBMIT_SELECT = `id, organizer_id, status, listing_type, admission_type, purchase_mode,
                       starts_at, ends_at, timezone, title,
                       accepts_stripe, accepts_manual, venue_name, venue_address, city,
                       coming_soon, cover_url, launch_requested_at, content_declaration, converted_from`;

/**
 * THE CONTENT RULE (owner, 2026-12-04): alcohol-centred, gambling, adult and
 * drug events are not allowed on Eventsli at all. Before anything goes live the
 * organizer answers the content question (POST /events/:id/content-declaration);
 * an event without that answer cannot be published, a teaser included. What the
 * event SAYS is screened at the publish itself (contentReview.js), which can
 * hold it for an admin but never blocks it here.
 */
function contentBlocker(event) {
  if (event.content_declaration) return null;
  return {
    status: 403,
    error: 'CONTENT_NOT_DECLARED',
    message: 'Confirm this event follows the Eventsli content guidelines before publishing it.',
  };
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A "COMING SOON" TEASER NEEDS FOUR THINGS (owner, 2026-11-17): a title, a
 * city, a cover and a rough date — plus the terms, like any publish.
 *
 * No venue, no ticket types, no payment method: those come when the organizer
 * opens sales, and `launchBlockers` below demands every one of them then. The
 * title is already required to create the row; the month is the event's dates
 * (see `roughMonth` in eventRules.js), and it must not be over.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function teaserBlockers({ event, userId }) {
  const blockers = [];

  if (!rules.canTransition(event.status, 'pending_review')) {
    blockers.push({
      status: 409,
      error: 'CONFLICT',
      message: `An event that is ${event.status} cannot be submitted for review.`,
    });
  }

  const { accepted, termsId, version } = await terms.hasAcceptedCurrent({
    userId, audience: 'organizer', eventId: event.id,
  });
  if (!accepted) {
    blockers.push({
      status: 403,
      error: 'TERMS_NOT_ACCEPTED',
      message: 'Review and accept the organizer terms for this event before publishing it.',
      meta: { termsId, version },
    });
  }

  const content = contentBlocker(event);
  if (content) blockers.push(content);

  // Measured on the END: a teaser for "this month" is still worth publishing.
  if (new Date(event.ends_at) <= new Date()) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: 'The month for this event is already over. Choose a later month before publishing.',
    });
  }

  const missing = [
    !String(event.city || '').trim() && 'a city',
    !event.cover_url && 'a cover image',
  ].filter(Boolean);
  if (missing.length > 0) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: `Add ${missing.join(' and ')} before publishing — a coming-soon page is the title, the city, the month and the picture.`,
      meta: { missing },
    });
  }

  return { blockers, termsId, termsVersion: version, termsAccepted: accepted };
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * OPENING SALES ON A LIVE TEASER — the normal publish checks, in full.
 *
 * Everything `submissionBlockers` asks of a new event (terms, a future date,
 * the venue, a way to pay, a price on every seat), with two differences:
 *
 *   · the status check is "is this a live teaser", not the review transition,
 *     because the event is already published and stays published;
 *   · on a TICKETED event the dates must no longer be the rough month. A
 *     ticket is for a time, at a door.
 *
 * Ticket types are checked by the client's checklist, as for a new event; the
 * unpriced-seat check below is the one that protects buyers.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function launchBlockers({ event, userId }) {
  const full = await submissionBlockers({ event, userId, launch: true });
  const blockers = full.blockers.slice();

  if (event.status !== 'published' || !event.coming_soon) {
    blockers.unshift({
      status: 409,
      error: 'CONFLICT',
      message: 'Only a coming-soon event that is live can open its ticket sales.',
    });
  }

  if (event.listing_type !== 'display_only' && rules.roughMonth({
    startsAt: event.starts_at, endsAt: event.ends_at, timezone: event.timezone,
  })) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: 'Set the exact start and end time in Event details before opening sales — the event still only has a month.',
      meta: { missing: ['exact dates'] },
    });
  }

  return { ...full, blockers };
}

/**
 * Everything standing between this event and the review queue, in the order
 * `submit` has always tested them.
 *
 * Returns ALL of them rather than the first. `submit` still refuses on
 * `blockers[0]`, so its behaviour is unchanged; the preview lists the rest, so
 * an organizer fixes three things in one pass instead of discovering them one
 * failed submission at a time.
 *
 * Each blocker carries the exact `status`, `error` and `message` the endpoint
 * responds with, because those strings are the ones already tested and already
 * mapped to recovery actions in the client.
 */
async function submissionBlockers({ event, userId, launch = false }) {
  const blockers = [];

  // Opening a live teaser's sales is checked by `launchBlockers`, which owns
  // the status question for that case.
  if (!launch && !rules.canTransition(event.status, 'pending_review')) {
    blockers.push({
      status: 409,
      error: 'CONFLICT',
      message: `An event that is ${event.status} cannot be submitted for review.`,
    });
  }

  // BRD §21 — the confirmation step. Accepting the terms is what turns the
  // financial settings from something displayed into something agreed.
  const { accepted, termsId, version } = await terms.hasAcceptedCurrent({
    userId, audience: 'organizer', eventId: event.id,
  });
  if (!accepted) {
    blockers.push({
      status: 403,
      error: 'TERMS_NOT_ACCEPTED',
      message: 'Review and accept the organizer terms for this event before submitting it.',
      meta: { termsId, version },
    });
  }

  const content = contentBlocker(event);
  if (content) blockers.push(content);

  if (new Date(event.starts_at) <= new Date()) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: 'This event starts in the past. Update the date before submitting.',
    });
  }

  /**
   * THE VENUE, CHECKED HERE RATHER THAN AT CREATION.
   *
   * Creation stays permissive on purpose — an organizer drafts an event before
   * they have booked a room, and refusing the draft would push them into
   * inventing a venue they then forget to correct. Publication is the point at
   * which it has to be true. It is also what keeps a DRAFT saveable with none
   * of this filled in.
   *
   * CITY is the one that changes behaviour rather than just completeness.
   * "Events near me" matches `events.city` against a coordinate table
   * (`utils/cityCoordinates.js`), and `nearestCity` filters `city IS NOT NULL`
   * — so an event published without one is invisible to that feature and to
   * `?city=`, silently, forever.
   */
  //
  // A DISPLAY-ONLY LISTING NEEDS ONLY THE CITY (2026-11-03, owner: "make
  // required information easier"). It sells nothing and nobody is scanned at
  // a door, so there is no "where do I go with my ticket" to answer — and a
  // city-wide festival or a venue still to be announced is still worth
  // listing. The city stays required: it is what makes the listing findable.
  //
  // THE VENUE ITSELF IS OPTIONAL (2026-11-22, the owner: "all optional if the
  // place is unknown"). A ticketed event may go on sale with its venue to be
  // announced, or at a private home whose details the organizer adds later;
  // the page says "Venue to be announced" until there is one. The city is
  // still required, for every event: without it the event is in no "near me".
  const missing = [
    !String(event.city || '').trim() && 'a city',
  ].filter(Boolean);

  if (missing.length > 0) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: `Add ${missing.join(', ')} before submitting — the city is what puts this event in “events near me”.`,
      meta: { missing },
    });
  }

  /**
   * A ticketed event cannot go on sale with no way to take the money — unless
   * there is no money. Demanding Stripe onboarding for an event that will never
   * charge anybody is where a community organizer abandons the product.
   */
  const readiness = await organizerReadiness(event.organizer_id);
  const { isFree, needs } = await eventSetup(event);
  const payment = rules.paymentReadiness({
    listingType: event.listing_type,
    acceptsStripe: event.accepts_stripe,
    acceptsManual: event.accepts_manual,
    isFree,
    ...readiness,
  });
  if (!payment.ok) {
    blockers.push({
      status: 409,
      error: 'PAYMENT_METHOD_REQUIRED',
      message: payment.reason === 'NO_CHANNEL'
        ? 'Choose how buyers pay for this event (Stripe, manual payment, or both) before submitting it.'
        : 'The payment option on this event is not set up yet. Connect Stripe or add a manual payment method, then submit.',
      meta: { reason: payment.reason },
    });
  }

  /**
   * ───────────────────────────────────────────────────────────────────────────
   * EVERY SEAT ON THE MAP HAS A PRICE.
   *
   * `seat_price_cents` resolves a seat as `COALESCE(override, tier.price_cents,
   * 0)`, so a seat with neither an override nor a ticket type is not an error
   * anywhere — it is a seat that costs nothing. A map is drawn before the
   * tiers are attached to it, which makes "no tier on any seat" the NORMAL
   * state of a half-built event, and nothing between that state and a live
   * checkout ever mentioned it.
   *
   * It reached production: an event with one $100 ticket type and thirty
   * unpriced seats advertised "From $100" and sold every seat for $0.00.
   * `hold_seats` now refuses the sale (20261012090000), but a refusal at the
   * till is the organizer finding out from a buyer. This is where they find out
   * from us, while the event is still theirs to fix.
   *
   * A seat priced at ZERO passes. Free events are a feature, and the
   * distinction this draws is between "costs nothing" and "has no price".
   *
   * `table_only` IS EXEMPT, and it is not an edge case. In that mode the table
   * is the product and carries its own `price_cents`; the chairs around it are
   * what the buyer gets, not what they choose. Demanding a ticket type on each
   * one would be demanding a price for something nobody can buy — and
   * `hold_seats` refuses an individual-seat hold on a table_only event before
   * it ever reaches the price.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const unpriced = event.purchase_mode === 'table_only'
    ? 0
    : await unpricedSeatCount(event.id);
  if (unpriced > 0) {
    blockers.push({
      status: 400,
      error: 'VALIDATION_ERROR',
      message: `${unpriced} seat${unpriced === 1 ? '' : 's'} on your seating map `
             + `${unpriced === 1 ? 'has' : 'have'} no price. Attach a ticket type to `
             + `${unpriced === 1 ? 'it' : 'them'} on the seating map, or set a price `
             + 'directly — otherwise those seats sell for nothing. A ticket type priced '
             + 'at zero is fine; no ticket type at all is not.',
      meta: { unpricedSeats: unpriced },
    });
  }

  return {
    blockers,
    termsId,
    termsVersion: version,
    termsAccepted: accepted,
    isFree,
    needs,
    payment,
    readiness,
  };
}

/**
 * Which set of checks applies to this event right now, and its answer in the
 * one shape `submit`, `open-sales` and the preview all read.
 *
 *   'teaser'  a coming-soon event being published
 *   'launch'  a live coming-soon event opening its sales
 *   'event'   everything else — the checks as they always were
 */
function checkMode(event) {
  if (!event.coming_soon) return 'event';
  return event.status === 'published' ? 'launch' : 'teaser';
}

async function blockersFor({ event, userId }) {
  const mode = checkMode(event);
  if (mode === 'launch') return { mode, ...await launchBlockers({ event, userId }) };
  if (mode === 'event') return { mode, ...await submissionBlockers({ event, userId }) };
  const [teaser, setup] = await Promise.all([teaserBlockers({ event, userId }), eventSetup(event)]);
  return { mode, ...teaser, ...setup, payment: { ok: true, reason: null }, readiness: null };
}

/** One priced line of the preview, from the same function that prices a sale. */
function priceLine({ label, kind, priceCents, detail, fees, stripe }) {
  const face = Number(priceCents) || 0;
  // One ticket, priced exactly as a card sale is charged: a direct charge on
  // the organizer's own account (TECH-AUDIT-LOG T-074), by the fees file.
  const b = priceSale({
    fees, subtotalCents: face, paidTickets: face > 0 ? 1 : 0, stripe, chargeModel: CHARGE_MODEL.DIRECT,
  });

  return {
    label,
    kind,
    detail: detail || null,
    faceCents: b.faceCents,
    eventTaxCents: b.eventTaxCents,
    commissionCents: b.commissionCents,
    commissionTaxCents: b.commissionTaxCents,
    paymentFeeCents: b.paymentFeeCents,
    // Stripe's processing fee on this order — billed to the ORGANIZER's own
    // Stripe account under direct charges, and already subtracted from
    // `organizerNetCents` below. An estimate from the platform's rate setting;
    // the organizer's real Stripe pricing is on their Stripe account.
    stripeCostCents: b.stripeCostCents,
    // The two numbers the whole dialog exists for.
    buyerTotalCents: b.buyerTotalCents,
    organizerNetCents: b.organizerNetCents,
    // What leaves the organizer's side in total, however it is split up.
    platformTakeCents: b.applicationFeeCents,
    isFree: b.subtotalCents === 0,
  };
}

/**
 * Everything the confirmation dialog shows, in one request.
 *
 * One round trip rather than six, because this opens on a click and a dialog
 * that fills in piece by piece is one an organizer starts reading before it has
 * finished changing.
 */
async function preview({ eventId, userId }) {
  const { data: event, error } = await supabase
    .from('events')
    // `purchase_mode` is read by `submissionBlockers` — a table_only event is
    // exempt from the unpriced-seat check. Selected here because this payload
    // is the one it is handed.
    .select(`id, slug, title, description, status, listing_type, admission_type, purchase_mode, category,
             venue_name, venue_address, city, country, venue_lat, venue_lng,
             venue_address_line2, venue_region, venue_postal_code, venue_directions,
             starts_at, ends_at, timezone, currency, cover_url,
             max_tickets_per_order, allow_ticket_transfer,
             ${EVENT_FEE_COLUMNS},
             accepts_stripe, accepts_manual, organizer_id, coming_soon, launch_requested_at,
             content_declaration, content_declared_at`)
    .eq('id', eventId)
    .single();
  if (error) throw new Error(error.message);

  const [state, stripe, { data: tiers }, { data: policies }, { data: map }] = await Promise.all([
    blockersFor({ event, userId }),
    stripeCostModel(),
    supabase.from('ticket_tiers')
      .select('id, name, price_cents, quantity, sold_count, kind, is_hidden, sort_order')
      .eq('event_id', eventId).order('sort_order').order('created_at'),
    supabase.from('event_policies')
      .select('id, kind, title, body, show_at_checkout')
      .eq('event_id', eventId).order('sort_order'),
    supabase.from('venue_maps').select('id').eq('event_id', eventId).maybeSingle(),
  ]);

  const fees = feesFromEvent(event);

  const lines = (tiers || []).map((t) => priceLine({
    label: t.name,
    kind: 'tier',
    priceCents: t.price_cents,
    detail: [
      t.quantity === null || t.quantity === undefined ? null : `${t.quantity} available`,
      t.is_hidden ? 'hidden from the public listing' : null,
    ].filter(Boolean).join(' · ') || null,
    fees,
    stripe,
  }));

  /**
   * Whole tables, grouped by price rather than listed one by one. Twelve tables
   * at $800 is one line an organizer can check, not twelve identical rows that
   * bury the ticket types above them.
   */
  if (map) {
    const { data: tables } = await supabase
      .from('tables').select('label, price_cents, seat_count')
      .eq('venue_map_id', map.id).not('price_cents', 'is', null);

    const byPrice = new Map();
    for (const t of tables || []) {
      const key = Number(t.price_cents);
      const seen = byPrice.get(key) || { count: 0, seats: 0 };
      byPrice.set(key, { count: seen.count + 1, seats: seen.seats + (Number(t.seat_count) || 0) });
    }
    for (const [priceCents, group] of [...byPrice.entries()].sort((a, b) => b[0] - a[0])) {
      lines.push(priceLine({
        label: group.count === 1 ? 'Whole table' : `Whole tables (${group.count})`,
        kind: 'table',
        priceCents,
        detail: `bought as a unit · seats ${group.seats}`,
        fees,
        stripe,
      }));
    }
  }

  return {
    event: {
      id: event.id,
      slug: event.slug,
      title: event.title,
      description: event.description,
      status: event.status,
      listingType: event.listing_type,
      admissionType: event.admission_type,
      category: event.category,
      venueName: event.venue_name,
      venueAddress: event.venue_address,
      ...addressFields(event),
      city: event.city,
      country: event.country,
      hasCoordinates: event.venue_lat !== null && event.venue_lng !== null,
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      timezone: event.timezone,
      currency: event.currency,
      coverUrl: event.cover_url,
      maxTicketsPerOrder: event.max_tickets_per_order,
      allowTicketTransfer: event.allow_ticket_transfer,
      acceptsStripe: event.accepts_stripe,
      acceptsManual: event.accepts_manual,
      comingSoon: event.coming_soon === true,
      roughMonth: rules.roughMonth({ startsAt: event.starts_at, endsAt: event.ends_at, timezone: event.timezone }),
    },
    // Which checks these are: publishing a teaser, opening its sales, or an
    // ordinary event — so the dialog can say what confirming does.
    mode: state.mode,
    fees: {
      ...fees,
      // The real card cost, so "Stripe takes" is a figure and not a rumour.
      stripe: { pct: stripe.pct, fixedCents: stripe.fixedCents },
    },
    lines,
    /** Ticket types exist at all — a submit with none is an empty event. */
    hasTickets: (tiers || []).length > 0 || lines.length > 0,
    policies: (policies || []).map((p) => ({
      id: p.id,
      kind: p.kind,
      title: p.title,
      body: p.body,
      showAtCheckout: p.show_at_checkout,
    })),
    terms: {
      accepted: state.termsAccepted,
      version: state.termsVersion ?? null,
    },
    // The content question (2026-12-04): answered or not, so the dialog shows
    // it as a step with its own state instead of only as a blocker.
    content: {
      declared: Boolean(event.content_declaration),
      declaredAt: event.content_declared_at || null,
    },
    isFree: state.isFree,
    needs: state.needs,
    blockers: state.blockers.map((b) => ({ code: b.error, message: b.message, meta: b.meta || null })),
    canSubmit: state.blockers.length === 0,
  };
}

module.exports = {
  organizerReadiness, eventSetup, submissionBlockers, teaserBlockers, launchBlockers,
  blockersFor, checkMode, preview, SUBMIT_SELECT, contentBlocker,
};
