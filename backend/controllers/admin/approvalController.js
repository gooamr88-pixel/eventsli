const { supabase } = require('../../config/supabase');
const events = require('../../services/eventService');
const { parsePagination, applyPagination, buildMeta } = require('../../middleware/pagination');
const { sendOk, sendFail, ERROR_STATUS } = require('../../utils/responseEnvelope');
const logger = require('../../utils/logger');
const { closeOpenCheckouts } = require('../../services/openCheckouts');
const { canReceivePayouts } = require('../../utils/payouts');
const { cancelEvent } = require('../../services/eventCancellation');
const aiQuota = require('../../services/ai/quotaService');
const publishing = require('../../services/eventPublishing');
const contentReview = require('../../services/contentReview');
const { frontendOrigin } = require('../../utils/frontendOrigin');
const spamCheck = require('../../services/spamCheck');
const listingConversion = require('../../services/listingConversion');

/**
 * BRD §16 — every event is reviewed before the public can see it.
 *
 * Approve, or reject WITH A REASON. The reason is mandatory and is shown to the
 * organizer: a rejection they cannot act on is a support ticket, and the point
 * of the loop is that they fix it and resubmit without one.
 */

// ─── GET /admin/approvals ───────────────────────────────────────────────────
async function queue(req, res, next) {
  try {
    const p = parsePagination(req, {
      sortable: ['created_at', 'starts_at', 'updated_at'],
      defaultSort: 'updated_at',
    });

    // Oldest waiting first by default — a review queue sorted newest-first
    // starves the events that have waited longest.
    const query = supabase
      .from('events')
      .select(`
        id, slug, title, status, country, currency, timezone, starts_at, ends_at,
        listing_type, created_at, updated_at, coming_soon, launch_requested_at, content_screen, created_via,
        spam_screen, converted_from,
        organizers ( id, display_name, country, stripe_onboarding_complete, stripe_payouts_enabled,
          trust_score, trust_level, trust_factors )
      `, { count: 'exact' })
      // Waiting for review, or a live "coming soon" event waiting for its
      // ticket sales to be approved (eventController.openSales).
      .or('status.eq.pending_review,and(status.eq.published,launch_requested_at.not.is.null)');

    const { data, error, count } = await applyPagination(
      query, { ...p, order: req.query.order === 'desc' ? 'desc' : 'asc' },
    );
    if (error) throw new Error(error.message);

    // Drafted with the Smart Event Creator. Shown so the reviewer reads the
    // description and highlights as AI-written copy the organizer accepted —
    // the review itself is unchanged (D-020). A failed lookup shows nothing
    // rather than failing the queue.
    const aiAssisted = await aiQuota.aiAssistedEventIds((data || []).map((e) => e.id))
      .catch(() => new Set());
    // The listings a ticketed request came from, so the reviewer can open both.
    const fromIds = [...new Set((data || []).map((e) => e.converted_from).filter(Boolean))];
    const fromSlugs = new Map();
    if (fromIds.length) {
      const { data: from } = await supabase.from('events').select('id, slug, title').in('id', fromIds);
      for (const f of from || []) fromSlugs.set(f.id, f);
    }

    return sendOk(res, (data || []).map((e) => ({
      id: e.id,
      slug: e.slug,
      title: e.title,
      aiAssisted: aiAssisted.has(e.id),
      country: e.country,
      currency: e.currency,
      startsAt: e.starts_at,
      endsAt: e.ends_at,
      // The queue printed every start time in UTC; an 8pm Toronto show read as
      // the next day.
      timezone: e.timezone,
      listingType: e.listing_type,
      // Posted from the attendee app (20270105090000): a display-only listing
      // by somebody who may never have used the dashboard. Always reviewed.
      fromApp: e.created_via === 'app',
      // What approving does: publish a coming-soon teaser, open a live
      // teaser's ticket sales, or publish an event as always.
      // 'convert' (2026-12-05): a live listing's host wants to sell tickets;
      // approving publishes this and retires the listing (listingConversion).
      request: e.launch_requested_at ? 'open_sales' : e.converted_from ? 'convert' : e.coming_soon ? 'coming_soon' : 'publish',
      convertedFrom: e.converted_from
        ? { id: e.converted_from, slug: fromSlugs.get(e.converted_from)?.slug || null, title: fromSlugs.get(e.converted_from)?.title || null }
        : null,
      // The spam check (2026-12-05): score, level and each signal in words.
      spam: e.spam_screen
        ? { score: e.spam_screen.score, level: e.spam_screen.level, signals: spamCheck.describe(e.spam_screen) }
        : null,
      comingSoon: e.coming_soon === true,
      submittedAt: e.launch_requested_at || e.updated_at,
      // The content rule (2026-12-04): what the check found, in plain words.
      // Empty when the event passed, or was held only by the approval switch.
      contentFindings: e.content_screen?.status === 'review' ? contentReview.describe(e.content_screen) : [],
      organizer: {
        id: e.organizers?.id,
        name: e.organizers?.display_name,
        country: e.organizers?.country,
        // Surfaced in the queue because approving a ticketed event whose
        // organizer cannot be paid produces a listing that takes money nobody
        // can collect. The reviewer should see it before deciding.
        canReceivePayouts: canReceivePayouts(e.organizers),
        // Host trust (2026-12-05): 0–100 from their record, with the reasons.
        trust: e.organizers?.trust_score === null || e.organizers?.trust_score === undefined ? null : {
          score: e.organizers.trust_score,
          level: e.organizers.trust_level,
          reasons: e.organizers.trust_factors?.reasons || [],
        },
      },
    })), { pagination: buildMeta(p, count) });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /admin/events/:eventId/approve ────────────────────────────────────
async function approve(req, res, next) {
  try {
    const { data: event } = await supabase
      .from('events')
      .select('id, status, listing_type, terms_accepted_id, organizer_id, coming_soon, launch_requested_at, organizers ( is_banned )')
      .eq('id', req.params.eventId).maybeSingle();

    if (!event) {
      return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    }
    // A live teaser asking to open its sales: approving puts it on sale.
    if (event.status === 'published' && event.launch_requested_at) {
      return approveLaunch(req, res, event);
    }
    // Explicitly the queue: a draft may now go to published too, but only by
    // its organizer's own Publish, never by an admin approving it.
    if (event.status !== 'pending_review') {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `Only an event awaiting review can be approved — this one is ${event.status}.`,
      });
    }
    // A ban stops an organizer selling (BRD §19). An event submitted before the
    // ban was still approvable, and approving it put a new listing on sale for
    // exactly the organizer the ban was meant to stop.
    const organizer = Array.isArray(event.organizers) ? event.organizers[0] : event.organizers;
    if (organizer?.is_banned) {
      return sendFail(res, {
        status: ERROR_STATUS.ORGANIZER_BANNED, error: 'ORGANIZER_BANNED',
        message: 'This organizer is banned from selling. Lift the ban first if this event should go on sale.',
      });
    }
    // The database enforces this too (published_requires_terms). Checking here
    // turns a constraint violation into a sentence a reviewer can act on.
    if (!event.terms_accepted_id) {
      return sendFail(res, {
        status: ERROR_STATUS.TERMS_NOT_ACCEPTED, error: 'TERMS_NOT_ACCEPTED',
        message: 'This event has no recorded terms acceptance and cannot be published.',
      });
    }

    const { data, error } = await supabase
      .from('events')
      .update({
        status: 'published',
        rejection_reason: null,
        reviewed_by: req.user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', event.id)
      // Optimistic lock: two reviewers opening the same queue must not both
      // publish, and the second must be told rather than silently succeed.
      .eq('status', 'pending_review')
      .select('id, slug, status, reviewed_at')
      .single();

    if (error || !data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event was already reviewed by someone else.',
      });
    }

    // Whatever the content check found, this admin has now looked at it: the
    // same findings will not hold the event again on its next edit.
    await contentReview.clearFindings({ eventId: event.id, adminId: req.user.id })
      .catch((err) => logger.warn({ err: err.message, eventId: event.id }, 'content: could not record cleared findings'));
    // A ticketed event made from a listing replaces it now (listingConversion).
    const replaced = await listingConversion.completeOnApprove(event.id)
      .catch((err) => { logger.error({ err: err.message, eventId: event.id }, 'listing conversion: approve step failed'); return null; });
    if (replaced?.listingSlug) publishing.refreshPublicPages(replaced.listingSlug);
    await audit(req, 'event.approved', event.id, replaced ? { replacedListing: replaced.listingSlug } : {});
    logger.info({ eventId: event.id, by: req.user.id }, 'event approved');
    publishing.inBackground('approval notice', publishing.notifyPublished({
      eventId: event.id, origin: frontendOrigin(req.headers.origin), direct: false,
    }));
    return sendOk(res, { id: data.id, slug: data.slug, status: data.status, reviewedAt: data.reviewed_at });
  } catch (err) {
    return next(err);
  }
}

/**
 * Approving a coming-soon event's request to open ticket sales. Its organizer
 * passed every publish check when they asked (eventController.openSales), and
 * any edit since withdrew the request — so what is approved is what was asked.
 */
async function approveLaunch(req, res, event) {
  const organizer = Array.isArray(event.organizers) ? event.organizers[0] : event.organizers;
  if (organizer?.is_banned) {
    return sendFail(res, {
      status: ERROR_STATUS.ORGANIZER_BANNED, error: 'ORGANIZER_BANNED',
      message: 'This organizer is banned from selling. Lift the ban first if this event should go on sale.',
    });
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('events')
    .update({
      coming_soon: false,
      launch_requested_at: null,
      sales_opened_at: now,
      rejection_reason: null,
      reviewed_by: req.user.id,
      reviewed_at: now,
      updated_at: now,
    })
    .eq('id', event.id)
    .eq('status', 'published')
    .eq('launch_requested_at', event.launch_requested_at)   // the request the reviewer saw
    .select('id, slug, status, reviewed_at')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    return sendFail(res, {
      status: 409, error: 'CONFLICT',
      message: 'This request changed or was already decided. Reload the queue.',
    });
  }

  await contentReview.clearFindings({ eventId: event.id, adminId: req.user.id })
    .catch((err) => logger.warn({ err: err.message, eventId: event.id }, 'content: could not record cleared findings'));
  await audit(req, 'event.sales_approved', event.id, {});
  logger.info({ eventId: event.id, by: req.user.id }, 'coming-soon event: ticket sales approved');
  publishing.inBackground('sales approved notices', publishing.notifySalesOpened({
    eventId: event.id, origin: frontendOrigin(req.headers.origin), direct: false,
  }));
  return sendOk(res, { id: data.id, slug: data.slug, status: data.status, reviewedAt: data.reviewed_at, salesOpened: true });
}

/**
 * Declining a coming-soon event's request to open sales. The teaser stays
 * live — nothing was on sale, and the people waiting are still waiting — and
 * the organizer is told why, with the reason, as for any rejection.
 */
async function declineLaunch(req, res, event, reason) {
  const { data, error } = await supabase
    .from('events')
    .update({
      launch_requested_at: null,
      rejection_reason: reason,
      reviewed_by: req.user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', event.id)
    .eq('launch_requested_at', event.launch_requested_at)
    .select('id, status, rejection_reason, reviewed_at')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    return sendFail(res, {
      status: 409, error: 'CONFLICT',
      message: 'This request changed or was already decided. Reload the queue.',
    });
  }
  await audit(req, 'event.sales_declined', event.id, { reason });
  publishing.inBackground('launch declined notice', publishing.notifyOrganizer({
    eventId: event.id, action: 'launch_declined', reason,
  }));
  return sendOk(res, {
    id: data.id, status: data.status, rejectionReason: data.rejection_reason,
    reviewedAt: data.reviewed_at, salesDeclined: true,
  });
}

// ─── POST /admin/events/:eventId/reject ─────────────────────────────────────
async function reject(req, res, next) {
  try {
    const reason = String(req.body.reason || '').trim();

    const { data: event } = await supabase
      .from('events').select('id, status, launch_requested_at').eq('id', req.params.eventId).maybeSingle();

    if (!event) {
      return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    }
    // From the queue, a launch request: decline the sales, keep the teaser.
    // `takeDown: true` is the admin choosing to remove the whole event instead.
    if (event.status === 'published' && event.launch_requested_at && req.body.takeDown !== true) {
      return declineLaunch(req, res, event, reason);
    }
    // From the queue, or — now that events publish first — a live event
    // reviewed afterwards: it comes down until the organizer fixes it.
    if (!['pending_review', 'published'].includes(event.status)) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `Only an event awaiting review or live on Eventsli can be rejected — this one is ${event.status}.`,
      });
    }
    const wasLive = event.status === 'published';

    const { data, error } = await supabase
      .from('events')
      .update({
        status: 'rejected',
        // Taking a teaser down ends any request to open its sales with it.
        launch_requested_at: null,
        rejection_reason: reason,
        reviewed_by: req.user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', event.id)
      .eq('status', event.status)
      .select('id, status, rejection_reason, reviewed_at')
      .single();

    if (error || !data) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: 'This event was already reviewed by someone else.',
      });
    }

    // Anyone mid-checkout on a live event is stopped before paying for it.
    const checkouts = wasLive ? await closeOpenCheckouts(event.id) : { released: 0 };
    await audit(req, 'event.rejected', event.id, { reason, wasLive, openCheckoutsClosed: checkouts.released });
    publishing.inBackground('rejection notice', publishing.notifyOrganizer({ eventId: event.id, action: 'rejected', reason, wasLive }));
    return sendOk(res, {
      id: data.id, status: data.status,
      rejectionReason: data.rejection_reason, reviewedAt: data.reviewed_at,
    });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /admin/events/:eventId/suspend ────────────────────────────────────
/**
 * Suspending pulls a live event out of public view for a breach or a legal
 * problem, and is reversible. It is not a cancellation: the event may still
 * happen. Cancelling is also the admin's (BRD §17), and is terminal — below.
 */
async function suspend(req, res, next) {
  try {
    const reason = String(req.body.reason || '').trim();
    const { data: event } = await supabase
      .from('events').select('id, status').eq('id', req.params.eventId).maybeSingle();

    if (!event) {
      return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    }
    if (!events.canTransition(event.status, 'suspended')) {
      return sendFail(res, {
        status: 409, error: 'CONFLICT',
        message: `An event that is ${event.status} cannot be suspended.`,
      });
    }

    const { data, error } = await supabase
      .from('events')
      .update({
        status: 'suspended',
        suspended_at: new Date().toISOString(),
        suspended_reason: reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', event.id).eq('status', 'published')
      .select('id, status, suspended_at, suspended_reason').single();

    if (error || !data) {
      return sendFail(res, { status: 409, error: 'CONFLICT', message: 'This event changed while you were reviewing it.' });
    }

    // Anyone still paying is stopped before the payment is taken.
    const checkouts = await closeOpenCheckouts(event.id);

    await audit(req, 'event.suspended', event.id, { reason, openCheckoutsClosed: checkouts.released });
    publishing.inBackground('suspension notice', publishing.notifyOrganizer({ eventId: event.id, action: 'suspended', reason }));
    return sendOk(res, {
      id: data.id, status: data.status,
      suspendedAt: data.suspended_at, suspendedReason: data.suspended_reason,
      openCheckoutsClosed: checkouts.released,
    });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /admin/events/:eventId/unsuspend ──────────────────────────────────
async function unsuspend(req, res, next) {
  try {
    const { data, error } = await supabase
      .from('events')
      .update({
        status: 'published',
        suspended_at: null, suspended_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.eventId).eq('status', 'suspended')
      .select('id, status').single();

    if (error || !data) {
      return sendFail(res, { status: 409, error: 'CONFLICT', message: 'That event is not suspended.' });
    }
    await audit(req, 'event.unsuspended', req.params.eventId, {});
    publishing.inBackground('restored notice', publishing.notifyOrganizer({ eventId: req.params.eventId, action: 'restored' }));
    return sendOk(res, { id: data.id, status: data.status });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /admin/events/:eventId/cancel ─────────────────────────────────────
/**
 * BRD §17 — only an admin cancels an event. The organizer can only ask (see
 * cancellation requests below). The work itself is `services/eventCancellation`,
 * shared with approving a request so the two can never drift apart.
 */
async function cancel(req, res, next) {
  try {
    const reason = String(req.body.reason || '').trim();
    const result = await cancelEvent({ eventId: req.params.eventId, reason, actorId: req.user.id });
    if (!result.ok) {
      return sendFail(res, { status: result.status, error: result.error, message: result.message });
    }

    await audit(req, 'event.cancelled', result.event.id,
      { reason, from: result.from, openCheckoutsClosed: result.openCheckoutsClosed });
    publishing.inBackground('cancellation notice', publishing.notifyOrganizer({ eventId: result.event.id, action: 'cancelled', reason }));
    return sendOk(res, {
      id: result.event.id, status: result.event.status,
      cancelledAt: result.event.cancelled_at, cancelledReason: result.event.cancelled_reason,
      openCheckoutsClosed: result.openCheckoutsClosed,
    });
  } catch (err) {
    return next(err);
  }
}

// ═══ CANCELLATION REQUESTS ══════════════════════════════════════════════════
/**
 * An organizer asks, with a reason; a super admin decides. Approving cancels the
 * event through the same `cancelEvent` as the direct cancel. Rejecting needs a
 * note, because the organizer is told why — a bare "no" is a support ticket.
 */

// ─── GET /admin/cancellation-requests ───────────────────────────────────────
async function cancellationRequests(req, res, next) {
  try {
    const status = ['pending', 'approved', 'rejected', 'withdrawn', 'all'].includes(req.query.status)
      ? req.query.status : 'pending';
    let query = supabase
      .from('event_cancellation_requests')
      .select(`
        id, reason, status, decision_note, decided_at, created_at,
        events ( id, slug, title, status, starts_at, timezone, currency ),
        organizers ( id, display_name ),
        profiles!event_cancellation_requests_requested_by_fkey ( email, full_name )
      `)
      // Oldest first while pending — a queue sorted newest-first starves the
      // requests that have waited longest.
      .order('created_at', { ascending: status === 'pending' })
      .limit(200);
    if (status !== 'all') query = query.eq('status', status);

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    return sendOk(res, (data || []).map((r) => ({
      id: r.id,
      reason: r.reason,
      status: r.status,
      decisionNote: r.decision_note,
      decidedAt: r.decided_at,
      createdAt: r.created_at,
      event: r.events ? {
        id: r.events.id, slug: r.events.slug, title: r.events.title, status: r.events.status,
        startsAt: r.events.starts_at, timezone: r.events.timezone,
      } : null,
      organizer: { id: r.organizers?.id, name: r.organizers?.display_name },
      requestedBy: { email: r.profiles?.email, name: r.profiles?.full_name },
    })));
  } catch (err) {
    return next(err);
  }
}

/** The pending request, with who to tell — or a refusal ready to send. */
async function pendingRequest(requestId) {
  const { data, error } = await supabase
    .from('event_cancellation_requests')
    .select(`
      id, event_id, status, reason,
      events ( id, title ),
      organizers ( display_name, profiles!organizers_owner_user_id_fkey ( email ) )
    `)
    .eq('id', requestId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { refusal: { status: 404, error: 'NOT_FOUND', message: 'No such cancellation request.' } };
  if (data.status !== 'pending') {
    return { refusal: { status: 409, error: 'CONFLICT', message: `This request was already ${data.status}.` } };
  }
  return { request: data };
}

function tellOrganizer(request, { approved, note }) {
  const email = require('../../services/emailService');
  email.sendCancellationDecided({
    to: request.organizers?.profiles?.email,
    organizerName: request.organizers?.display_name,
    event: { title: request.events?.title || 'your event' },
    approved,
    note,
  }).catch((e) => logger.error({ err: e.message, requestId: request.id }, 'cancellation decision email failed'));
}

// ─── POST /admin/cancellation-requests/:requestId/approve ───────────────────
async function approveCancellation(req, res, next) {
  try {
    const { request, refusal } = await pendingRequest(req.params.requestId);
    if (refusal) return sendFail(res, refusal);

    const note = String(req.body.note || '').trim() || null;
    // The organizer's own words are the recorded reason: it is their event and
    // their explanation that buyers are owed.
    const result = await cancelEvent({ eventId: request.event_id, reason: request.reason, actorId: req.user.id });
    if (!result.ok) {
      return sendFail(res, { status: result.status, error: result.error, message: result.message });
    }

    // cancelEvent marked the request approved; the note is added on top.
    if (note) {
      await supabase.from('event_cancellation_requests')
        .update({ decision_note: note }).eq('id', request.id);
    }

    await audit(req, 'event.cancellation_approved', request.event_id, {
      requestId: request.id, reason: request.reason, note, from: result.from,
      openCheckoutsClosed: result.openCheckoutsClosed,
    });
    tellOrganizer(request, { approved: true, note });

    return sendOk(res, { id: request.id, status: 'approved', eventStatus: 'cancelled' });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /admin/cancellation-requests/:requestId/reject ────────────────────
async function rejectCancellation(req, res, next) {
  try {
    const { request, refusal } = await pendingRequest(req.params.requestId);
    if (refusal) return sendFail(res, refusal);

    const note = String(req.body.note).trim();
    const { data, error } = await supabase
      .from('event_cancellation_requests')
      .update({ status: 'rejected', decision_note: note, decided_by: req.user.id, decided_at: new Date().toISOString() })
      .eq('id', request.id)
      .eq('status', 'pending')   // optimistic lock: another admin may have decided
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      return sendFail(res, { status: 409, error: 'CONFLICT', message: 'Someone decided this request while you were reading it.' });
    }

    await audit(req, 'event.cancellation_rejected', request.event_id, { requestId: request.id, note });
    tellOrganizer(request, { approved: false, note });

    return sendOk(res, { id: request.id, status: 'rejected' });
  } catch (err) {
    return next(err);
  }
}

/**
 * The audit trail (BRD §19).
 *
 * Never allowed to fail the action: an admin approving an event must not be
 * blocked because the audit insert had a bad day. The old version caught a
 * THROW, but supabase-js returns a refused insert as `{ error }` rather than
 * throwing, so the catch never ran. auditService reads the result.
 */
const { writeAudit } = require('../../services/auditService');

function audit(req, action, targetId, payload) {
  return writeAudit(req, { action, targetType: 'event', targetId, payload });
}

module.exports = {
  queue, approve, reject, suspend, unsuspend, cancel,
  cancellationRequests, approveCancellation, rejectCancellation,
};
