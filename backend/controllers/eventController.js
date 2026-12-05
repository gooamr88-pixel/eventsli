const { supabase } = require('../config/supabase');
const { addressFields } = require('../utils/venueAddress');
const { uniqueSlug } = require('../utils/slug');
const events = require('../services/eventService');
const terms = require('../services/termsService');
const {
  termsAcceptedFor, TERMS_ACCEPTABLE_FROM, paymentChoices, paymentFlags,
} = require('../services/eventRules');
// The namespace as well as the named imports: `setup` below calls two more of
// them, and adding every one to the destructuring above makes a long list
// longer without making anything clearer.
const rules = require('../services/eventRules');
// The submit checks, the readiness read and the `needs` derivation live in one
// service because `submit` and the pre-submit preview must never disagree
// about what is outstanding.
const submission = require('../services/submissionService');
const { parsePagination, applyPagination, buildMeta } = require('../middleware/pagination');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const { safeSearch } = require('../utils/search');
const logger = require('../utils/logger');
const aiQuota = require('../services/ai/quotaService');
const publishing = require('../services/eventPublishing');
const comingSoon = require('../services/comingSoonService');
const { frontendOrigin } = require('../utils/frontendOrigin');
const partnerSwitches = require('../services/partnerSwitches');
const changeRequests = require('../services/eventChangeRequests');
const contentRule = require('../services/contentRule');
const contentReview = require('../services/contentReview');
const trustService = require('../services/trustService');
const spamCheck = require('../services/spamCheck');

/**
 * `city` AND `venue_place_id` WERE BOTH MISSING FROM THIS LIST.
 *
 * `city` has existed since 20260916100000 and is the column "events near me"
 * filters on — but no organizer screen ever read it back, because it was not
 * selected. Venue search fills it now, so it has to return.
 *
 * A PostgREST column list, not SQL: it has no comment syntax of its own, which
 * is why this note is out here.
 */
const SELECT = `
  id, organizer_id, slug, title, description, venue_name, venue_address, country, timezone,
  venue_address_line2, venue_region, venue_postal_code, venue_directions,
  starts_at, ends_at, status, listing_type, purchase_mode, admission_type, category,
  cover_url, cover_path, logo_url, logo_path, highlights, venue_lat, venue_lng, currency,
  city, venue_place_id,
  commission_pct, commission_fixed_cents, commission_tax_pct, payment_fee_mode, payment_fee_pct,
  payment_fee_fixed_cents, fee_bearer, commission_bearer, event_tax_pct,
  max_tickets_per_order, allow_ticket_transfer, allow_ticket_resend, holder_details,
  rejection_reason, reviewed_at, cancelled_at, cancelled_reason,
  suspended_at, suspended_reason, terms_accepted_id, created_at, updated_at,
  accepts_stripe, accepts_manual, offline_payment_hours, archived_at, archived_from,
  coming_soon, launch_requested_at, sales_opened_at,
  is_private, access_password_set_at, access_password_min, access_password_max, locked_preview, locked_reveal,
  content_declared_at
`;

// Both moved to services/submissionService.js, where `submit` and its preview
// read them from the same place. Bound to the old names so every call site
// below reads as it always has.
const { organizerReadiness, eventSetup: setup } = submission;

const PAYMENT_UNAVAILABLE = 'Choose a payment option you have set up: connect Stripe or add a manual payment method first.';

/** The event's year where it happens — a New Year's Eve party is that year's. */
function yearIn(startsAt, timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: timezone }).format(new Date(startsAt));
  } catch {
    return null;
  }
}

// ─── POST /events ───────────────────────────────────────────────────────────
async function create(req, res, next) {
  try {
    const organizerId = req.user.access.organizerId;
    const country = String(req.body.country).toUpperCase();

    // The organization comes first: an event is published under a brand, and
    // buyers are shown who they are buying from.
    const readiness = await organizerReadiness(organizerId);
    if (!readiness.setupComplete) {
      return sendFail(res, {
        status: 403, error: 'ORGANIZER_SETUP_REQUIRED',
        message: 'Set up your organization (its name, brand and description) before creating an event.',
      });
    }

    // Payments. A listing takes none. A ticketed event takes one of the choices
    // the organizer has actually set up; with none set up it is created as a
    // draft that takes nothing yet, and submit refuses it until one exists.
    const ticketed = (req.body.listingType || 'ticketed') === 'ticketed';
    let payments = { accepts_stripe: false, accepts_manual: false };
    if (ticketed && req.body.paymentOption) {
      if (!paymentChoices(readiness).includes(req.body.paymentOption)) {
        return sendFail(res, { status: 400, error: 'PAYMENT_METHOD_UNAVAILABLE', message: PAYMENT_UNAVAILABLE });
      }
      payments = paymentFlags(req.body.paymentOption);
    }

    // Throws VALIDATION_ERROR for a country we do not sell into (BRD §07).
    const currency = await events.currencyForCountry(country);
    const financials = await events.defaultFinancials(currency);

    const slug = await uniqueSlug(req.body.title, async (candidate) => {
      const { data } = await supabase.from('events').select('id').eq('slug', candidate).maybeSingle();
      return !!data;
    }, { qualifiers: { city: req.body.city, year: yearIn(req.body.startsAt, req.body.timezone) } });

    const { data, error } = await supabase
      .from('events')
      .insert({
        organizer_id: organizerId,
        slug,
        title: String(req.body.title).trim(),
        description: req.body.description ? String(req.body.description) : null,
        venue_name: req.body.venueName || null,
        venue_address: req.body.venueAddress || null,
        venue_address_line2: req.body.venueAddressLine2 || null,
        venue_region: req.body.venueRegion || null,
        venue_postal_code: req.body.venuePostalCode || null,
        venue_directions: req.body.venueDirections || null,
        city: req.body.city || null,
        /**
         * ─────────────────────────────────────────────────────────────────────
         * WHAT VENUE SEARCH WRITES, and all five move together.
         *
         * The wizard's venue field searches Google Places and fills the name,
         * the address and the city from one chosen result; `venue_place_id`
         * records WHICH result, and the coordinates draw the map on the public
         * event page. Before this they were four hand-typed boxes and a
         * separate screen that asked the organizer to copy two numbers out of
         * Google Maps by hand.
         *
         * `city` is in this list because it was MISSING. The column has existed
         * since 20260916100000 and the wizard has sent the field since it was
         * added, and this insert never read it — so every event created since
         * then has a null city, and "events near me", which filters on exactly
         * this column, could not see any of them. The wizard's own comment says
         * "manually entered venues never appeared there"; this is why.
         *
         * `|| null` rather than `?? null` throughout: an empty string is not a
         * venue, and storing one would make `venue_name IS NULL` stop meaning
         * "no venue".
         * ─────────────────────────────────────────────────────────────────────
         */
        venue_place_id: req.body.venuePlaceId || null,
        // Both or neither. The route refuses half a pin and `venue_coords_together`
        // refuses it again in the database; this only has to avoid inventing one.
        venue_lat: req.body.venueLat === undefined || req.body.venueLat === null || req.body.venueLat === ''
          ? null : Number(req.body.venueLat),
        venue_lng: req.body.venueLng === undefined || req.body.venueLng === null || req.body.venueLng === ''
          ? null : Number(req.body.venueLng),
        country,
        timezone: req.body.timezone,
        starts_at: req.body.startsAt,
        ends_at: req.body.endsAt,
        currency,
        listing_type: req.body.listingType || 'ticketed',
        purchase_mode: req.body.purchaseMode || 'seat_only',
        /**
         * WRITTEN AT LAST. The route has validated `admissionType` since general
         * admission existed and the wizard has always sent it, but this insert
         * never read it — so the column's default, 'reserved', won every time,
         * and an organizer who chose General admission was then asked to draw a
         * seating map for an event that has none (I-017). Same default here as
         * the column, so an older client that omits it is unchanged.
         */
        admission_type: req.body.admissionType || 'reserved',
        category: req.body.category || 'other',
        fee_bearer: req.body.feeBearer || 'buyer',
        // Only when sent: the column's default ('organizer') otherwise (2026-12-05).
        ...(req.body.commissionBearer ? { commission_bearer: req.body.commissionBearer } : {}),
        // Only when sent, so the column defaults still decide otherwise. Both
        // were settable by PATCH alone, and no organizer screen sends a PATCH.
        ...(req.body.maxTicketsPerOrder !== undefined
          ? { max_tickets_per_order: Number(req.body.maxTicketsPerOrder) } : {}),
        ...(req.body.allowTicketTransfer !== undefined
          ? { allow_ticket_transfer: req.body.allowTicketTransfer === true || req.body.allowTicketTransfer === 'true' } : {}),
        ...(req.body.allowTicketResend !== undefined
          ? { allow_ticket_resend: req.body.allowTicketResend === true || req.body.allowTicketResend === 'true' } : {}),
        ...(req.body.holderDetails !== undefined ? { holder_details: req.body.holderDetails } : {}),
        ...financials,
        ...payments,
        // A coming-soon teaser (20261124090000): published with a title, a city,
        // a cover and a month; its sales open later through POST /open-sales.
        coming_soon: req.body.comingSoon === true,
        status: 'draft',
      })
      .select(SELECT)
      .single();

    if (error) throw new Error(error.message);

    // Drafted with the Smart Event Creator: tie the generation to the event so
    // a reviewer can see it was AI-assisted (D-020). Best effort — the event
    // exists either way, and a failed link must not turn a 201 into a 500.
    if (req.body.aiGenerationId) {
      await aiQuota.attachEvent({ generationId: req.body.aiGenerationId, organizerId, eventId: data.id })
        .catch((e) => logger.warn({ err: e.message, eventId: data.id }, 'could not link the AI generation to its event'));
    }
    return sendOk(res, shape(data), { status: 201 });
  } catch (err) {
    if (err.code === 'VALIDATION_ERROR') {
      return sendFail(res, { status: 400, error: 'VALIDATION_ERROR', message: err.message });
    }
    return next(err);
  }
}

// ─── GET /events ────────────────────────────────────────────────────────────
async function list(req, res, next) {
  try {
    const p = parsePagination(req, {
      sortable: ['created_at', 'starts_at', 'title', 'status'],
      defaultSort: 'created_at',
    });

    let query = supabase
      .from('events')
      .select(SELECT, { count: 'exact' })
      .eq('organizer_id', req.user.access.organizerId);

    if (req.query.status) query = query.eq('status', req.query.status);
    // Sanitised like every other search: this one went into `ilike` untouched.
    const safe = safeSearch(p.q);
    if (safe) query = query.ilike('title', `%${safe}%`);

    const [{ data, error, count }, currentTermsId] = await Promise.all([
      applyPagination(query, p),
      currentOrganizerTermsId(),
    ]);
    if (error) throw new Error(error.message);

    // Which events said yes to sponsors / vendors: the sidebar shows those
    // screens only for them (services/partnerSwitches.js).
    const ids = (data || []).map((e) => e.id);
    const partners = await partnerSwitches.partnersOn(ids);
    // Offline payments waiting for the organizer to approve, per event: the
    // sidebar's "Offline payments" row shows the number (owner, 2026-11-24:
    // "where is the offline payments section where the organizer approves?").
    const awaiting = new Map();
    if (ids.length) {
      const { data: rows, error: awaitingError } = await supabase
        .from('offline_payments').select('event_id').eq('status', 'awaiting').in('event_id', ids);
      if (awaitingError) throw new Error(awaitingError.message);
      for (const r of rows || []) awaiting.set(r.event_id, (awaiting.get(r.event_id) || 0) + 1);
    }
    return sendOk(
      res,
      (data || []).map((e) => ({
        ...shape(e, { currentTermsId }), partners: partners.get(e.id), offlineAwaiting: awaiting.get(e.id) || 0,
      })),
      { pagination: buildMeta(p, count) },
    );
  } catch (err) {
    return next(err);
  }
}

// ─── GET /events/:eventId ───────────────────────────────────────────────────
async function get(req, res, next) {
  try {
    const [{ data, error }, currentTermsId, { data: requests }] = await Promise.all([
      supabase.from('events').select(SELECT).eq('id', req.params.eventId).single(),
      currentOrganizerTermsId(),
      // The latest request only: the page says where the most recent one stands.
      supabase.from('event_cancellation_requests')
        .select('id, reason, status, decision_note, decided_at, created_at')
        .eq('event_id', req.params.eventId)
        .order('created_at', { ascending: false })
        .limit(1),
    ]);
    if (error) throw new Error(error.message);
    // How many people asked to hear when sales open — a count, never the list.
    const waiting = data.coming_soon || data.sales_opened_at
      ? await comingSoon.waitingCount(data.id) : null;
    const partners = await partnerSwitches.partnersOn([data.id]);
    // The latest change to a live event sent for review (eventChangeRequests.js).
    // A failed read costs the banner, never the event page.
    const changeRequest = await changeRequests.latestFor(data.id).catch((err) => {
      logger.warn({ err: err.message, eventId: data.id }, 'change request could not be read');
      return null;
    });
    return sendOk(res, {
      ...shape(data, { currentTermsId }),
      partners: partners.get(data.id),
      ...await setup(data),
      notifyCount: waiting,
      cancellationRequest: shapeCancellationRequest(requests?.[0]),
      changeRequest,
      // Whether "Publish" puts it live now or sends it to the approval queue
      // (services/eventPublishing.js) — so the page can say which.
      requiresApproval: await publishing.requiresApproval(),
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * The id of the organizer terms in force, or null. Null is not an error here:
 * with no terms published nothing can be submitted anyway, and `submit` says so.
 */
async function currentOrganizerTermsId() {
  try {
    return (await terms.currentVersion('organizer')).id;
  } catch {
    return null;
  }
}

// ─── PATCH /events/:eventId ─────────────────────────────────────────────────
const { writeAudit } = require('../services/auditService');

async function update(req, res, next) {
  try {
    const isAdmin = !!req.user.access.isAdmin;
    // `reason` is an admin's note for the audit trail, not an event field.
    const { reason, ...fields } = req.body || {};
    const { allowed, denied } = events.partitionPatch(fields, { isAdmin });

    // Named explicitly rather than silently dropped: an organizer who thinks
    // they set their commission to 0% and got a 200 back has been misled.
    if (denied.length > 0) {
      return sendFail(res, {
        status: 403, error: 'FORBIDDEN',
        message: `You cannot change: ${denied.join(', ')}.`,
        meta: { deniedFields: denied },
      });
    }
    if (Object.keys(allowed).length === 0) {
      return sendFail(res, { status: 400, error: 'VALIDATION_ERROR', message: 'Nothing to update.' });
    }

    // An admin's edit is audited with what each field was, so read those too.
    // The column names come from partitionPatch's allowlist, never the request.
    // An organizer's edit that goes to review keeps what each field was too,
    // for the reviewer's before-and-after (eventChangeRequests.js).
    const auditColumns = Object.keys(allowed);
    const { data: current } = await supabase
      .from('events')
      .select([...new Set(['status', 'slug', 'organizer_id', 'country', 'currency', 'starts_at', 'ends_at', 'coming_soon', 'launch_requested_at', ...auditColumns])].join(', '))
      .eq('id', req.params.eventId).single();

    // A cancelled event is a historical record, not a draft (BRD §17).
    if (['cancelled', 'completed'].includes(current.status)) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `A ${current.status} event cannot be edited.`,
      });
    }
    // Nor is an archived one edited in place. Restoring it to `published`
    // skips review, which is only safe because nothing changed while it was away.
    if (current.status === 'archived' && !isAdmin) {
      return sendFail(res, {
        status: 409, error: 'EVENT_ARCHIVED',
        message: 'This event is archived. Restore it first to make changes.',
      });
    }

    // Switching a payment channel ON is only allowed for one the organizer has
    // set up. Switching one off is always allowed; submit catches "none left".
    if (!isAdmin && (allowed.accepts_stripe === true || allowed.accepts_manual === true)) {
      const readiness = await organizerReadiness(req.user.access.organizerId);
      if ((allowed.accepts_stripe === true && !readiness.stripeReady)
        || (allowed.accepts_manual === true && !readiness.manualReady)) {
        return sendFail(res, { status: 400, error: 'PAYMENT_METHOD_UNAVAILABLE', message: PAYMENT_UNAVAILABLE });
      }
    }
    // A listing sells nothing, so it takes nothing.
    if (allowed.listing_type === 'display_only') {
      allowed.accepts_stripe = false;
      allowed.accepts_manual = false;
    }

    // BRD §16 — the reviewer approves what they saw. See editConsequence.
    const columns = Object.keys(allowed);
    const touchesSaleLocked = !isAdmin && columns.some((c) => events.LOCKED_AFTER_SALE.includes(c));
    let consequence = events.editConsequence({
      status: current.status,
      columns,
      isAdmin,
      hasPaidOrders: touchesSaleLocked ? await events.hasPaidOrders(req.params.eventId) : false,
      comingSoon: current.coming_soon === true,
      launchRequested: Boolean(current.launch_requested_at),
    });

    /**
     * ─────────────────────────────────────────────────────────────────────
     * ON SALE: SAVED FOR REVIEW, NOT REFUSED (owner, 2026-11-24: "edit event
     * details but after review from us"). The reviewed fields come out of
     * this update and into a change request (eventChangeRequests.js); what
     * may change on a live event without review still saves now. The public
     * event stays exactly as approved until an admin approves the request.
     *
     * A venue under review takes its map pin with it: a pin applied now for
     * a venue that is not would put the map on the wrong building.
     * ─────────────────────────────────────────────────────────────────────
     */
    let forReview = null;
    if (consequence.reason === 'EVENT_ON_SALE') {
      forReview = {};
      const venueReviewed = consequence.refused.some((c) => ['venue_name', 'venue_address', 'venue_place_id'].includes(c));
      const moving = [...consequence.refused, ...(venueReviewed ? ['venue_lat', 'venue_lng'] : [])];
      for (const c of moving) {
        if (c in allowed) { forReview[c] = allowed[c]; delete allowed[c]; }
      }
      if (forReview.country) forReview.country = String(forReview.country).toUpperCase();
      // Refused now, not at approval: dates that could never be approved.
      const startsAt = forReview.starts_at ?? current.starts_at;
      const endsAt = forReview.ends_at ?? current.ends_at;
      if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
        return sendFail(res, { status: 400, error: 'VALIDATION_ERROR', message: 'The event has to end after it starts.' });
      }
      consequence = { ...consequence, refused: [], reason: null };
    }

    /**
     * THE CONTENT RULE ON A LIVE EVENT (2026-12-04). The description and the
     * highlights change on a live event without review, so they are screened
     * here: a field whose new text finds something its live text did not is
     * not saved now — it goes to an admin as a change request, like a new
     * title would. Words only (no AI): this runs on every save.
     */
    if (!isAdmin && current.status === 'published') {
      const LIVE_TEXT = ['description', 'highlights'];
      for (const column of LIVE_TEXT.filter((c) => c in allowed)) {
        const before = contentRule.screenEventText({ [column]: current[column] }).hits.map((h) => h.label);
        const after = contentRule.screenEventText({ [column]: allowed[column] });
        const fresh = after.status === 'review' && after.hits.some((h) => !before.includes(h.label));
        if (fresh) {
          forReview = forReview || {};
          forReview[column] = allowed[column];
          delete allowed[column];
          logger.info({ eventId: req.params.eventId, column }, 'live edit held for a content check');
        }
      }
      if (Object.keys(allowed).length === 0) allowed.updated_at = new Date().toISOString();
    }

    if (consequence.refused.length > 0) {
      const fields = consequence.refused.map(events.apiFieldName);
      const message = {
        LOCKED_AFTER_SALE: `Tickets have already sold, so ${fields.join(', ')} can no longer change.`,
        COMING_SOON_LOCKED: 'This event is live, so it cannot switch between coming soon and on sale here. '
          + 'A coming-soon event goes on sale with “Open ticket sales”.',
      }[consequence.reason]
        || `This event is on sale, so ${fields.join(', ')} cannot change without Eventsli `
          + 'reviewing it again. Contact us to make this change.';
      return sendFail(res, {
        status: 409, error: 'CONFLICT', message,
        meta: { lockedFields: fields, reason: consequence.reason },
      });
    }
    // An edit to a live teaser waiting for its sales to be approved withdraws
    // the request: the admin approves what they saw (editConsequence).
    if (consequence.withdrawsLaunch) allowed.launch_requested_at = null;

    // Changing the country implies changing the currency (BRD §07), which the
    // database refuses once anything has sold. Check here so the message is
    // readable rather than a raw constraint violation.
    if (allowed.country && allowed.country.toUpperCase() !== current.country) {
      const newCurrency = await events.currencyForCountry(allowed.country);
      if (newCurrency !== current.currency && await events.hasPaidOrders(req.params.eventId)) {
        return sendFail(res, {
          status: 409, error: 'CURRENCY_LOCKED_AFTER_SALE',
          message: 'Tickets have already sold in ' + current.currency +
                   ', so this event cannot move to a country that uses a different currency.',
        });
      }
      allowed.country = allowed.country.toUpperCase();
      allowed.currency = newCurrency;
    }

    // An edit to an event under review withdraws it: it goes back to draft and
    // is submitted again, so the reviewer never approves content they did not see.
    if (consequence.returnsToDraft) allowed.status = 'draft';
    allowed.updated_at = new Date().toISOString();

    const { data, error } = await supabase
      .from('events').update(allowed)
      .eq('id', req.params.eventId)
      // Optimistic lock. Without it an edit racing an approval could put a
      // just-published event back to draft, or edit it past the rules above.
      .eq('status', current.status)
      .select(SELECT)
      .maybeSingle();
    // A listing posted from the app stays a listing (20270105090000).
    if (error && String(error.message).includes('events_app_listing_display_only')) {
      return sendFail(res, {
        status: 409, error: 'APP_LISTING_DISPLAY_ONLY',
        message: 'This event was posted from the app as a listing, so it cannot sell tickets. To sell tickets, create a new event.',
      });
    }
    if (error) throw new Error(error.message);
    if (!data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event changed while you were editing it. Reload and try again.',
      });
    }

    // A published event that moved: its ticket holders are texted (best-effort,
    // once per order per new time; services/sms/notifications.js).
    if (data.status === 'published' && allowed.starts_at && current.starts_at
      && new Date(data.starts_at).getTime() !== new Date(current.starts_at).getTime()) {
      require('../services/sms/notifications').scheduleChanged(req.params.eventId, current.starts_at);
      // …and told in the attendee app, with everyone who saved it (best-effort).
      require('../services/attendeeNotifications').eventMoved(req.params.eventId);
    }

    // BRD §19 — an admin changing an organizer's event is on the record: what
    // each field was, what it became, and why. This endpoint wrote nothing.
    if (isAdmin) {
      const changed = columns.filter((c) => c !== 'updated_at');
      await writeAudit(req, {
        action: 'event.edited', targetType: 'event', targetId: req.params.eventId,
        payload: {
          reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
          before: Object.fromEntries(changed.map((c) => [c, current[c] ?? null])),
          after: Object.fromEntries(changed.map((c) => [c, data[c] ?? null])),
        },
      });
    } else {
      // Who pays the card fee and the booking fee change on a live event with
      // sales, without review (owner, 2026-12-05), so the organizer's change is
      // on the record: a buyer asking why their fee differs from a friend's
      // has an answer.
      for (const column of ['fee_bearer', 'commission_bearer']) {
        if (column in allowed && current[column] !== data[column]) {
          await writeAudit(req, {
            action: `event.${column}_changed`, targetType: 'event', targetId: req.params.eventId,
            payload: { before: current[column] ?? null, after: data[column] ?? null, status: current.status },
          });
        }
      }
    }

    // A live event's page changed: drop the cached copies — its page, the
    // listings, the homepage — so buyers see it now. This was teasers only, so
    // a new date, title or cover on any other live event took up to a minute
    // to reach the listings, and read as "my changes are not showing".
    if (data.status === 'published') publishing.refreshPublicPages(data.slug);

    // The reviewed part of an edit to a live event, kept for an admin.
    let changeRequest;
    if (forReview && Object.keys(forReview).length > 0) {
      changeRequest = await changeRequests.request({
        eventId: req.params.eventId,
        organizerId: current.organizer_id,
        userId: req.user.id,
        changes: forReview,
        current,
      });
    }

    const currentTermsId = await currentOrganizerTermsId();
    const meta = {
      ...(consequence.returnsToDraft ? { returnedToDraft: true } : {}),
      ...(consequence.withdrawsLaunch ? { launchWithdrawn: true } : {}),
      // `null`: every reviewed field was put back to what is live.
      ...(changeRequest !== undefined ? { changeRequest } : {}),
    };
    return sendOk(
      res,
      shape(data, { currentTermsId }),
      Object.keys(meta).length ? { meta } : undefined,
    );
  } catch (err) {
    if (err.code === 'VALIDATION_ERROR') {
      return sendFail(res, { status: 400, error: 'VALIDATION_ERROR', message: err.message });
    }
    return next(err);
  }
}

// ─── POST /events/:eventId/submit ───────────────────────────────────────────
// BRD §16 — an organizer cannot publish; they submit for review.
async function submitForReview(req, res, next) {
  try {
    const { data: event } = await supabase
      .from('events')
      .select(submission.SUBMIT_SELECT)
      .eq('id', req.params.eventId).single();

    /**
     * EVERY CHECK, IN ONE PLACE, AND THE FIRST ONE REFUSES.
     *
     * These used to be written out here: the status transition, the terms, the
     * date, the venue, the payment channel. They now come from the service the
     * pre-submit preview also reads, so the dialog an organizer confirms and
     * the endpoint that answers them cannot disagree.
     *
     * Still first-blocker-wins, with the same status, code, message and meta
     * each check has always produced — the client maps several of those codes
     * to a recovery action.
     */
    // A live teaser is already published; its next step is opening sales.
    if (submission.checkMode(event) === 'launch') {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This coming-soon event is already live. Use “Open ticket sales” to put it on sale.',
      });
    }

    // A teaser is checked for its four things; any other event as it always was.
    const { blockers, termsId } = await submission.blockersFor({
      event, userId: req.user.id,
    });
    if (blockers.length > 0) {
      const [first] = blockers;
      return sendFail(res, {
        status: first.status,
        error: first.error,
        message: first.message,
        ...(first.meta ? { meta: first.meta } : {}),
      });
    }

    /**
     * PUBLISH FIRST, REVIEW AFTER (services/eventPublishing.js). Every check a
     * reviewer relied on has just passed (`submissionBlockers`: terms, venue or
     * city, tickets, payment, a banned organizer never reaching this route), so
     * the event goes live at once and the admins are emailed to review it.
     * With `require_approval` switched on it waits in the queue as before.
     */
    // The content rule (2026-12-04): what the event says is screened now, and a
    // finding holds it for an admin whatever the approval switch says.
    const screen = await contentReview.screenEvent(event.id);
    const heldForContent = screen.status === 'review';
    // The spam check and the host's trust (2026-12-05): "likely spam" waits
    // for a person whatever the approval switch says.
    const hostTrust = await trustService.refreshQuietly(event.organizer_id);
    const spam = await spamCheck.screenEvent(event.id, { trustLevel: hostTrust?.level ?? null });
    const heldForSpam = !heldForContent && spam.level === 'likely';
    // A listing turned into a ticketed event is a new way to take money from
    // people who found it free: always reviewed (services/listingConversion.js).
    const heldForConversion = !heldForContent && !heldForSpam && Boolean(event.converted_from);
    const direct = !heldForContent && !heldForSpam && !heldForConversion && !(await publishing.requiresApproval());
    const { data, error } = await supabase
      .from('events')
      .update({
        status: direct ? 'published' : 'pending_review',
        rejection_reason: null,      // a resubmission clears the previous verdict
        terms_accepted_id: termsId,
        ...(direct ? { reviewed_by: null, reviewed_at: null } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', event.id)
      .eq('status', event.status)    // optimistic lock against a concurrent change
      .select(SELECT)
      .single();

    if (error) throw new Error(error.message);
    if (direct) {
      logger.info({ eventId: event.id }, 'event published directly by its organizer');
      publishing.inBackground('publish notices', publishing.notifyPublished({
        eventId: event.id, origin: frontendOrigin(req.headers.origin), direct: true,
      }));
    }
    if (heldForContent) {
      logger.info({ eventId: event.id, findings: screen.findings }, 'event held for a content check');
      publishing.inBackground('content hold notice', publishing.notifyContentHold({
        eventId: event.id, origin: frontendOrigin(req.headers.origin),
        findings: [...contentReview.describe(screen), ...spamCheck.describe(spam).map((r) => `Spam check: ${r}`)],
      }));
    }
    if (heldForSpam || heldForConversion) {
      logger.info({ eventId: event.id, spam: spam.score, conversion: heldForConversion }, 'event held for review');
      publishing.inBackground('review notice', publishing.notifyReview({
        eventId: event.id,
        origin: frontendOrigin(req.headers.origin),
        kind: heldForSpam ? 'spam' : 'conversion',
        notes: spamCheck.describe(spam),
      }));
    }
    return sendOk(res, {
      ...shape(data, { currentTermsId: termsId }),
      publishedDirectly: direct,
      heldForContentCheck: heldForContent,
      heldForSpamCheck: heldForSpam,
      heldForConversionReview: heldForConversion,
    });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /events/:eventId/open-sales ───────────────────────────────────────
/**
 * A LIVE "COMING SOON" EVENT GOES ON SALE (owner, 2026-11-17).
 *
 * The normal publish checks, in full (`submission.launchBlockers`): terms,
 * venue, exact times, a way to pay, a price on every seat. Then, as for any
 * publish:
 *
 *   approval off  the teaser flag comes off at once — the Buy button appears,
 *                 the organizer and the admins are emailed, and everybody on
 *                 the notify list is told by the notice job;
 *   approval on   `launch_requested_at` is set and an admin decides from the
 *                 approval queue. The teaser stays live meanwhile, so the page
 *                 people were sent to does not vanish while it waits.
 */
async function openSales(req, res, next) {
  try {
    const { data: event, error: readError } = await supabase
      .from('events')
      .select(submission.SUBMIT_SELECT)
      .eq('id', req.params.eventId).single();
    if (readError) throw new Error(readError.message);

    if (event.launch_requested_at) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'Opening ticket sales is already waiting for Eventsli to approve it.',
      });
    }

    const { blockers, termsId } = await submission.launchBlockers({ event, userId: req.user.id });
    if (blockers.length > 0) {
      const [first] = blockers;
      return sendFail(res, {
        status: first.status,
        error: first.error,
        message: first.message,
        ...(first.meta ? { meta: first.meta } : {}),
      });
    }

    // Opening sales screens again: the teaser may have gained ticket types,
    // add-ons and a description since it went live.
    const screen = await contentReview.screenEvent(event.id);
    const heldForContent = screen.status === 'review';
    const direct = !heldForContent && !(await publishing.requiresApproval());
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('events')
      .update(direct
        ? {
          coming_soon: false, sales_opened_at: now, launch_requested_at: null,
          rejection_reason: null, terms_accepted_id: termsId, updated_at: now,
        }
        : { launch_requested_at: now, rejection_reason: null, terms_accepted_id: termsId, updated_at: now })
      .eq('id', event.id)
      .eq('status', 'published')
      .eq('coming_soon', true)          // optimistic lock: not already opened
      .is('launch_requested_at', null)
      .select(SELECT)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event changed a moment ago. Reload and try again.',
      });
    }

    await writeAudit(req, {
      action: direct ? 'event.sales_opened' : 'event.sales_requested',
      targetType: 'event', targetId: event.id, payload: {},
    });
    if (direct) {
      logger.info({ eventId: event.id }, 'coming-soon event opened its ticket sales');
      publishing.inBackground('sales opened notices', publishing.notifySalesOpened({
        eventId: event.id, origin: frontendOrigin(req.headers.origin), direct: true,
      }));
    }
    if (heldForContent) {
      publishing.inBackground('content hold notice', publishing.notifyContentHold({
        eventId: event.id, origin: frontendOrigin(req.headers.origin), findings: contentReview.describe(screen),
      }));
    }
    return sendOk(res, {
      ...shape(data, { currentTermsId: termsId }), salesOpenedDirectly: direct, heldForContentCheck: heldForContent,
    });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /events/:eventId/convert ──────────────────────────────────────────
/**
 * A live free listing starts selling tickets (2026-12-05). Makes (or returns
 * the open) ticketed draft copied from it; the listing stays live until an
 * admin approves the ticketed version (services/listingConversion.js).
 */
async function convertListing(req, res, next) {
  try {
    const listingConversion = require('../services/listingConversion');
    const { event, reused } = await listingConversion.convert({
      listingId: req.params.eventId, organizerId: req.user.access.organizerId,
    });
    if (!reused) {
      await writeAudit(req, {
        action: 'listing.conversion_started', targetType: 'event', targetId: event.id,
        payload: { from: req.params.eventId, via: 'dashboard' },
      });
    }
    return sendOk(res, { eventId: event.id, slug: event.slug, status: event.status, reused }, { status: reused ? 200 : 201 });
  } catch (err) {
    if (err instanceof require('../services/listingConversion').ConversionError) {
      return sendFail(res, { status: err.status, error: err.code, message: err.message });
    }
    return next(err);
  }
}

// ─── GET /events/:eventId/submission-preview ────────────────────────────────
/**
 * WHAT THE ORGANIZER IS ABOUT TO AGREE TO, before anything is sent.
 *
 * Read-only, and deliberately separate from `submit`: this is what fills the
 * confirmation dialog — the event as buyers will see it, every fee, what a
 * buyer pays, what Eventsli takes, what Stripe costs, what the organizer
 * receives, and the policies that will travel with the ticket. Pressing Submit
 * used to send the event on the first click, which is a decision about money
 * made on a button with no figures next to it.
 */
async function submissionPreview(req, res, next) {
  try {
    const [preview, requiresApproval] = await Promise.all([
      submission.preview({ eventId: req.params.eventId, userId: req.user.id }),
      publishing.requiresApproval(),
    ]);
    return sendOk(res, { ...preview, requiresApproval });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /events/:eventId/accept-terms ─────────────────────────────────────
// BRD §21. Records the acceptance AND stamps it on the event, in one request.
//
// It used to do only the first. The event's `terms_accepted_id` — the field
// the dashboard reads — was written by `submit` alone, so after accepting the
// page still showed the terms step and kept Submit disabled behind a flag only
// Submit could set. See `termsAcceptedFor` in eventRules.js.
//
// `updated_at` is deliberately left alone: accepting is not an edit, and the
// details form re-seeds from that timestamp.
async function acceptTerms(req, res, next) {
  try {
    const { data: event, error: readError } = await supabase
      .from('events').select('id, status, coming_soon').eq('id', req.params.eventId).single();
    if (readError) throw new Error(readError.message);

    // Before submitting, and on a live teaser before its sales open.
    if (!rules.canAcceptTerms({ status: event.status, comingSoon: event.coming_soon === true })) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `This event is ${event.status.replace('_', ' ')}, so its terms were already agreed when it was submitted.`,
      });
    }

    const current = await terms.currentVersion('organizer');
    const acceptance = await terms.accept({
      userId: req.user.id, termsId: current.id, eventId: event.id, req,
    });

    const { data, error } = await supabase
      .from('events')
      .update({ terms_accepted_id: current.id })
      .eq('id', event.id)
      .eq('status', event.status)    // optimistic lock, as submit does
      .select(SELECT)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event changed while you were accepting the terms. Reload and try again.',
      });
    }

    return sendOk(res, {
      accepted: true,
      version: current.version,
      termsId: current.id,
      acceptedAt: acceptance.accepted_at,
      // The updated event, so the page can move on without a second request.
      event: shape(data, { currentTermsId: current.id }),
    });
  } catch (err) {
    if (err.code === 'CONFLICT') {
      return sendFail(res, { status: 409, error: 'CONFLICT', message: err.message });
    }
    return next(err);
  }
}

// ─── POST /events/:eventId/content-declaration ──────────────────────────────
/**
 * THE CONTENT QUESTION (owner, 2026-12-04): is the event built around alcohol,
 * gambling, adult content or drugs? Each of the four answered explicitly.
 *
 *   all "no"   stored on the event with who and when; the publish step's
 *              CONTENT_NOT_DECLARED blocker clears.
 *   any "yes"  refused with CONTENT_NOT_ALLOWED and NOT stored — such an event
 *              cannot be on Eventsli, and the database refuses a stored yes
 *              (events_content_declaration_clean).
 *
 * Like accepting the terms, answering is not an edit: `updated_at` is left
 * alone, and it is allowed in the same states the terms are.
 */
async function declareContent(req, res, next) {
  try {
    const answer = contentRule.readDeclaration(req.body);
    if (answer.state === 'missing') {
      return sendFail(res, {
        status: 400, error: 'VALIDATION_ERROR',
        message: 'Answer each part of the content question.',
      });
    }
    if (answer.state === 'declared_yes') {
      logger.info({ eventId: req.params.eventId, yes: answer.yes }, 'content declaration: a prohibited answer, refused');
      return sendFail(res, {
        status: 422, error: 'CONTENT_NOT_ALLOWED',
        message: 'Eventsli doesn’t carry events built around alcohol, gambling, adult content or drugs, so this event can’t be published. See our content guidelines for what is allowed.',
        meta: { categories: answer.yes, guidelines: '/guidelines' },
      });
    }

    const { data: event, error: readError } = await supabase
      .from('events').select('id, status, coming_soon').eq('id', req.params.eventId).single();
    if (readError) throw new Error(readError.message);
    if (!rules.canAcceptTerms({ status: event.status, comingSoon: event.coming_soon === true })) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `This event is ${event.status.replace('_', ' ')}, so its content was already confirmed when it was submitted.`,
      });
    }

    const declaredAt = new Date().toISOString();
    const { data, error } = await supabase
      .from('events')
      .update({
        content_declaration: { ...answer.answers, version: contentRule.RULE_VERSION },
        content_declared_at: declaredAt,
        content_declared_by: req.user.id,
      })
      .eq('id', event.id)
      .eq('status', event.status)
      .select(SELECT)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event changed while you were answering. Reload and try again.',
      });
    }
    return sendOk(res, { declared: true, declaredAt, event: shape(data) });
  } catch (err) {
    return next(err);
  }
}

// Cancellation is not here. BRD §17: the organizer cannot cancel an event —
// see `admin/approvalController.cancel`.

/**
 * `currentTermsId` is the organizer terms version in force. Without it a stamp
 * from any version reads as accepted — right for callers outside the terms flow
 * (the cover upload), and `submit` still checks the current version itself.
 */
function shape(e, { currentTermsId = null } = {}) {
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    description: e.description,
    venue: { name: e.venue_name, address: e.venue_address },
    venueAddress: e.venue_address,
    ...addressFields(e),
    // The three fields venue search fills alongside the name, carried back so
    // the wizard and "Manage event" can show what was chosen and re-edit it.
    city: e.city || null,
    venuePlaceId: e.venue_place_id || null,
    country: e.country,
    timezone: e.timezone,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    status: e.status,
    listingType: e.listing_type,
    purchaseMode: e.purchase_mode,
    // Reserved seating or general admission. The single field most of the
    // organizer's interface branches on — see `eventRules.eventNeeds`.
    admissionType: e.admission_type || 'reserved',
    category: e.category,
    // `coverPath` is the organizer's own view of their event, and they need it:
    // the confirm step sends back the path it was given, and a page reloaded
    // mid-flow has to know which object is already current. It is absent from
    // every public shape — outside the dashboard the URL is the whole story.
    cover: e.cover_url ? { url: e.cover_url, path: e.cover_path } : null,
    // Not a second cover. The cover is the photograph at the top of the page;
    // the logo is the mark that says whose event this is, and neither stands in
    // for a missing one.
    logo: e.logo_url ? { url: e.logo_url, path: e.logo_path } : null,
    // Short selling points under the description. `|| []` because the column
    // defaults to an empty array but an older row read through a narrower
    // SELECT arrives undefined, and a client mapping over undefined throws.
    highlights: Array.isArray(e.highlights) ? e.highlights : [],
    // Where the venue actually is, for the map on the event page. Deliberately
    // independent of the address — a venue can be findable by name with no pin.
    venueLocation: e.venue_lat === null || e.venue_lat === undefined
      ? null
      : { lat: Number(e.venue_lat), lng: Number(e.venue_lng) },
    currency: e.currency,
    // The organizer must see every amount they will bear (BRD §04, §21).
    // From the fees file: the same shape the admin's fee screen returns.
    fees: require('../utils/fees').shapeEventFees(e),
    rules: {
      maxTicketsPerOrder: e.max_tickets_per_order,
      allowTicketTransfer: e.allow_ticket_transfer,
      // Buyers may have the tickets emailed again (2026-12-03). On unless turned off.
      allowTicketResend: e.allow_ticket_resend !== false,
      // Per-ticket holder forms at checkout (2026-11-19). 'required' before the migration.
      holderDetails: e.holder_details || 'required',
    },
    payments: {
      acceptsStripe: !!e.accepts_stripe,
      acceptsManual: !!e.accepts_manual,
      offlinePaymentHours: e.offline_payment_hours ?? null,
    },
    archivedAt: e.archived_at || null,
    archivedFrom: e.archived_from || null,
    // Private, behind a password (2026-11-22). Never the password or its hash.
    privacy: {
      isPrivate: e.is_private === true,
      hasPassword: Boolean(e.access_password_set_at),
      passwordSetAt: e.access_password_set_at || null,
      // The organizer's length rule; null = the default (4 to 100).
      passwordMin: e.access_password_min ?? null,
      passwordMax: e.access_password_max ?? null,
      // What a locked visitor sees (2026-11-22, migration 20261209090000).
      lockedPreview: e.locked_preview || 'blur',
      lockedReveal: Array.isArray(e.locked_reveal) ? e.locked_reveal : ['title', 'organizer'],
    },
    /**
     * A "coming soon" teaser (20261124090000). `roughMonth` is `'YYYY-MM'`
     * while the dates are still the whole month — the teaser's rough date —
     * and null once exact times are set.
     */
    comingSoon: e.coming_soon === true,
    roughMonth: rules.roughMonth({ startsAt: e.starts_at, endsAt: e.ends_at, timezone: e.timezone }),
    launchRequestedAt: e.launch_requested_at || null,
    salesOpenedAt: e.sales_opened_at || null,
    review: {
      rejectionReason: e.rejection_reason,
      reviewedAt: e.reviewed_at,
      termsAccepted: termsAcceptedFor(e, currentTermsId),
      // The content rule (2026-12-04): the organizer confirmed the event is
      // not built around alcohol, gambling, adult content or drugs.
      contentDeclared: Boolean(e.content_declared_at),
    },
    cancelledAt: e.cancelled_at,
    cancelledReason: e.cancelled_reason,
    suspendedAt: e.suspended_at,
    suspendedReason: e.suspended_reason,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
  };
}

function shapeCancellationRequest(r) {
  if (!r) return null;
  return {
    id: r.id,
    reason: r.reason,
    status: r.status,
    decisionNote: r.decision_note,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  };
}

/**
 * PUT / DELETE /events/:eventId/partners/:kind — the overview's "Will this
 * event have sponsors? vendors?" switch. See services/partnerSwitches.js.
 */
function partnerSwitch(on) {
  return async (req, res, next) => {
    try {
      const fn = on ? partnerSwitches.turnOn : partnerSwitches.turnOff;
      return sendOk(res, await fn(req.params.kind, req.params.eventId));
    } catch (err) {
      if (err instanceof partnerSwitches.PartnerSwitchError) {
        return sendFail(res, { status: err.code === 'CONFLICT' ? 409 : 400, error: err.code, message: err.message });
      }
      return next(err);
    }
  };
}
const turnPartnersOn = partnerSwitch(true);
const turnPartnersOff = partnerSwitch(false);

// ─── DELETE /events/:eventId/change-request ─────────────────────────────────
/** The organizer takes back a change to their live event that is waiting for review. */
async function withdrawChange(req, res, next) {
  try {
    const request = await changeRequests.withdraw(req.params.eventId);
    return sendOk(res, request);
  } catch (err) {
    if (err.code === 'NOT_FOUND') return sendFail(res, { status: 404, error: 'NOT_FOUND', message: err.message });
    return next(err);
  }
}

module.exports = {
  turnPartnersOn, turnPartnersOff, withdrawChange,
  create, list, get, update, submitForReview, openSales, convertListing, submissionPreview, acceptTerms, declareContent, shape,
  shapeCancellationRequest,
  organizerReadiness, SELECT,
};
