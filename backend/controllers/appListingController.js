const { supabase } = require('../config/supabase');
const { uniqueSlug } = require('../utils/slug');
const events = require('../services/eventService');
const terms = require('../services/termsService');
const submission = require('../services/submissionService');
const contentRule = require('../services/contentRule');
const contentReview = require('../services/contentReview');
const publishing = require('../services/eventPublishing');
const places = require('../services/placesService');
const marketsSvc = require('../services/marketsService');
const { openCountries } = require('../utils/markets');
const { writeAudit } = require('../services/auditService');
const { frontendOrigin } = require('../utils/frontendOrigin');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const listing = require('../utils/appListings');
const { limitsFor, levelFor, TRUSTED_AT } = require('../utils/trustScore');
const trust = require('../services/trustService');
const spamCheck = require('../services/spamCheck');
const discoverySettings = require('../services/discoverySettings');
const listingConversion = require('../services/listingConversion');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * /me/listings — POST AN EVENT FROM THE ATTENDEE APP (2026-12-05).
 *
 * A display-only listing: shown on Eventsli, no tickets. The person posting it
 * needs an organizer profile (anyone may have one, BRD §15); the app makes it
 * with the existing POST /organizer, then uses these routes.
 *
 * These routes exist instead of the app calling /events directly because the
 * things that make an app listing different are decided HERE, not by the
 * phone:
 *   • it is display-only, general admission, takes no payment;
 *   • it waits for an admin, whatever the approval switch says — the one
 *     exception (2026-12-05, off by default): app_listings.auto_publish_trusted
 *     lets a TRUSTED host's listing with clean content and spam checks go live;
 *   • the spam check (services/spamCheck.js) and the host's trust
 *     (services/trustService.js), which also sets the host's limits;
 *   • the content rule's declaration and screen run on the way in, exactly as
 *     for a dashboard event (the same blockers, the same screen, the same
 *     findings in the queue);
 *   • the app's limits (utils/appListings.js).
 *
 * They act only on events the app made (`created_via = 'app'`). Events made
 * on the dashboard are managed there.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const COLUMNS = `id, slug, title, description, category, status, rejection_reason, organizer_id,
  starts_at, ends_at, timezone, venue_name, venue_address, city, country, venue_place_id,
  venue_lat, venue_lng, cover_url, created_at, listing_type, created_via, converted_to`;

function fail(res, status, error, message, meta) {
  return sendFail(res, { status, error, message, ...(meta ? { meta } : {}) });
}

/** This host's app limits: more room for trusted hosts, less for risky ones. */
function limitsOf(host) {
  return limitsFor(host?.trust_level || levelFor(host?.trust_score), listing.LIMITS);
}

async function hostFor(userId) {
  const { data, error } = await supabase
    .from('organizers')
    .select('id, display_name, legal_name, description, country, policies_accepted_at, is_banned, trust_score, trust_level')
    .eq('owner_user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** How many app listings this organizer made today, has waiting, and has live. */
async function countsFor(organizerId, now = new Date()) {
  const base = () => supabase.from('events').select('id', { count: 'exact', head: true })
    .eq('organizer_id', organizerId).eq('created_via', 'app');
  const [today, waiting, live] = await Promise.all([
    base().gte('created_at', new Date(now.getTime() - 86_400_000).toISOString()),
    base().eq('status', 'pending_review'),
    base().eq('status', 'published').gt('ends_at', now.toISOString()),
  ]);
  for (const r of [today, waiting, live]) if (r.error) throw new Error(r.error.message);
  return { newToday: today.count || 0, waiting: waiting.count || 0, live: live.count || 0 };
}

/** The caller's own app listing, or null (someone else's reads as not found). */
async function ownListing(req) {
  const organizerId = req.user.access.organizerId;
  if (!organizerId) return null;
  const { data, error } = await supabase.from('events').select(COLUMNS)
    .eq('id', req.params.listingId).eq('organizer_id', organizerId).eq('created_via', 'app')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** The ticketed versions already started from these listings: listing id → { eventId, status, continueUrl }. */
async function ticketDrafts(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { data, error } = await supabase.from('events').select('id, status, converted_from')
    .in('converted_from', ids).in('status', listingConversion.OPEN);
  if (error) {
    logger.warn({ err: error.message }, 'app listings: could not read ticketed drafts');
    return out;
  }
  const site = frontendOrigin(null);
  for (const e of data || []) {
    out.set(e.converted_from, { eventId: e.id, status: e.status, continueUrl: `${site}/organizer/events/${e.id}` });
  }
  return out;
}

const notFound = (res) => fail(res, 404, 'NOT_FOUND', 'That listing does not exist.');

function needsHost(req, res) {
  if (!req.user.access.organizerId) {
    fail(res, 409, 'HOST_PROFILE_REQUIRED', 'Set up your host profile first.');
    return true;
  }
  if (req.user.access.organizerBanned) {
    fail(res, 403, 'ORGANIZER_BANNED', 'This host account is suspended. Contact support to appeal.');
    return true;
  }
  return false;
}

// ─── GET /me/listings/start ─────────────────────────────────────────────────
/** Everything the app's "Post an event" flow needs before its first step. */
async function start(req, res, next) {
  try {
    const host = await hostFor(req.user.id);
    const counts = host ? await countsFor(host.id) : { newToday: 0, waiting: 0, live: 0 };
    const site = frontendOrigin(null);
    // Where a host profile may be made: the countries open to organizers,
    // exactly as POST /organizer checks (organizerController.create).
    const setting = host ? undefined : await marketsSvc.currencySetting();
    const hostCountries = host ? [] : openCountries(setting === undefined ? undefined : (setting.by_country ?? {}));
    return sendOk(res, {
      host: host ? {
        displayName: host.display_name,
        country: host.country,
        setupComplete: Boolean(host.display_name?.trim() && host.legal_name?.trim()
          && host.description?.trim() && host.policies_accepted_at),
        banned: host.is_banned === true,
      } : null,
      suggestedName: req.user.access.fullName || '',
      hostCountries,
      counts,
      limits: {
        newPerDay: limitsOf(host).NEW_PER_DAY,
        waiting: limitsOf(host).WAITING,
        live: limitsOf(host).LIVE,
        maxDaysLong: listing.LIMITS.MAX_DAYS_LONG,
        title: listing.LIMITS.TITLE,
        description: listing.LIMITS.DESCRIPTION,
      },
      canCreate: host ? listing.canCreate(counts, limitsOf(host)) : { ok: true },
      placesEnabled: places.isEnabled(),
      links: {
        sellTickets: `${site}/organizer/events/new`,
        organizerTerms: `${site}/terms/organizer`,
        guidelines: `${site}/guidelines`,
      },
    });
  } catch (err) {
    return next(err);
  }
}

// ─── GET /me/listings ───────────────────────────────────────────────────────
async function list(req, res, next) {
  try {
    const organizerId = req.user.access.organizerId;
    if (!organizerId) return sendOk(res, []);
    const { data, error } = await supabase.from('events').select(COLUMNS)
      .eq('organizer_id', organizerId).eq('created_via', 'app')
      .order('starts_at', { ascending: true })
      .limit(100);
    if (error) throw new Error(error.message);
    const now = new Date();
    const drafts = await ticketDrafts((data || []).map((r) => r.id));
    return sendOk(res, (data || []).map((r) => listing.shape({ ...r, ticketDraft: drafts.get(r.id) }, now)));
  } catch (err) {
    return next(err);
  }
}

// ─── GET /me/listings/:listingId ────────────────────────────────────────────
async function get(req, res, next) {
  try {
    const row = await ownListing(req);
    if (!row) return notFound(res);
    const drafts = await ticketDrafts([row.id]);
    return sendOk(res, listing.shape({ ...row, ticketDraft: drafts.get(row.id) }));
  } catch (err) {
    return next(err);
  }
}

// ─── POST /me/listings ──────────────────────────────────────────────────────
/** A draft listing. Sent for review by POST /:id/submit, after the photo is added. */
async function create(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const organizerId = req.user.access.organizerId;

    const host = await hostFor(req.user.id);
    const ready = await submission.organizerReadiness(organizerId);
    if (!ready.setupComplete) {
      return fail(res, 403, 'ORGANIZER_SETUP_REQUIRED', 'Finish your host profile before posting an event.');
    }

    const allowed = listing.canCreate(await countsFor(organizerId), limitsOf(host));
    if (!allowed.ok) return fail(res, 429, 'LISTING_LIMIT', allowed.message);

    const times = listing.resolveTimes({
      startLocal: req.body.startLocal, endLocal: req.body.endLocal, timeZone: req.body.timezone,
    });
    if (!times.ok) return fail(res, 400, 'VALIDATION_ERROR', times.message, { field: times.field });

    // The market is the host's country, as on the dashboard (wizardModel).
    const country = host.country;
    const currency = await events.currencyForCountry(country);
    const financials = await events.defaultFinancials(currency);
    const cols = listing.columnsFrom(req.body);
    const slug = await uniqueSlug(cols.title, async (candidate) => {
      const { data } = await supabase.from('events').select('id').eq('slug', candidate).maybeSingle();
      return !!data;
    }, { qualifiers: { city: cols.city, year: times.startsAt.slice(0, 4) } });

    const { data, error } = await supabase.from('events').insert({
      organizer_id: organizerId,
      slug,
      ...cols,
      country,
      currency,
      timezone: req.body.timezone,
      starts_at: times.startsAt,
      ends_at: times.endsAt,
      ...financials,
      // What makes it a listing, decided here and nowhere else.
      listing_type: 'display_only',
      admission_type: 'general',
      accepts_stripe: false,
      accepts_manual: false,
      coming_soon: false,
      created_via: 'app',
      status: 'draft',
    }).select(COLUMNS).single();
    if (error) throw new Error(error.message);

    await writeAudit(req, {
      action: 'listing.created_in_app', targetType: 'event', targetId: data.id, payload: { title: data.title },
    });
    return sendOk(res, listing.shape(data), { status: 201 });
  } catch (err) {
    if (err.code === 'VALIDATION_ERROR') return fail(res, 400, 'VALIDATION_ERROR', err.message);
    return next(err);
  }
}

// ─── PATCH /me/listings/:listingId ──────────────────────────────────────────
/**
 * Edits before it is live. An edit to one waiting for review takes it back
 * out of the queue (TRANSITIONS: "an edit withdraws it") — the reviewer must
 * see what will go live, so it is sent again. A live listing is edited on the
 * website, where changes to a live event are reviewed.
 */
async function update(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    if (!listing.EDITABLE.includes(row.status)) {
      return fail(res, 409, 'CONFLICT', row.status === 'published'
        ? 'This listing is live. Edit it on the website, where changes to live events are reviewed.'
        : 'This listing can no longer be changed.');
    }

    const patch = listing.columnsFrom(req.body, { partial: true });
    const timeZone = req.body.timezone ?? row.timezone;
    if (req.body.startLocal !== undefined || req.body.endLocal !== undefined || req.body.timezone !== undefined) {
      const current = listing.shape(row);
      const times = listing.resolveTimes({
        startLocal: req.body.startLocal ?? current.startLocal,
        endLocal: req.body.endLocal ?? current.endLocal,
        timeZone,
      });
      if (!times.ok) return fail(res, 400, 'VALIDATION_ERROR', times.message, { field: times.field });
      Object.assign(patch, { timezone: timeZone, starts_at: times.startsAt, ends_at: times.endsAt });
    }
    if (Object.keys(patch).length === 0) return fail(res, 400, 'VALIDATION_ERROR', 'Nothing to update.');

    const { data, error } = await supabase.from('events').update({
      ...patch,
      ...(row.status === 'pending_review' ? { status: 'draft' } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', row.id).eq('status', row.status).select(COLUMNS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fail(res, 409, 'CONFLICT', 'This listing changed a moment ago. Reload and try again.');
    return sendOk(res, listing.shape(data));
  } catch (err) {
    return next(err);
  }
}

// ─── POST /me/listings/:listingId/submit ────────────────────────────────────
/**
 * Send it for review: the content question, the organizer terms, every
 * dashboard publish check (submissionService.blockersFor), the content screen
 * and the spam check — then the approval queue (see the trusted-host exception
 * in the header). Admins are emailed.
 */
async function submit(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    if (row.status === 'pending_review') {
      return fail(res, 409, 'CONFLICT', 'This listing is already waiting for review.');
    }
    if (!listing.SUBMITTABLE.includes(row.status)) {
      return fail(res, 409, 'CONFLICT', `A listing that is ${row.status.replace('_', ' ')} cannot be sent for review.`);
    }

    // Trust is worked out afresh: a rejection an hour ago counts now.
    const hostTrust = await trust.refreshQuietly(row.organizer_id)
      || { score: null, level: (await hostFor(req.user.id))?.trust_level || 'new' };
    const allowed = listing.canSubmit(await countsFor(row.organizer_id), limitsFor(hostTrust.level, listing.LIMITS));
    if (!allowed.ok) return fail(res, 429, 'LISTING_LIMIT', allowed.message);

    // The content question — the same four answers the dashboard asks for.
    const answer = contentRule.readDeclaration(req.body.declaration);
    if (answer.state === 'missing') {
      return fail(res, 400, 'VALIDATION_ERROR', 'Answer each part of the content question.');
    }
    if (answer.state === 'declared_yes') {
      logger.info({ eventId: row.id, yes: answer.yes }, 'app listing: a prohibited content answer, refused');
      return fail(res, 422, 'CONTENT_NOT_ALLOWED',
        'Eventsli doesn’t carry events built around alcohol, gambling, adult content or drugs, so this event can’t be posted.',
        { categories: answer.yes, guidelines: '/guidelines' });
    }
    if (req.body.acceptTerms !== true) {
      return fail(res, 400, 'TERMS_NOT_ACCEPTED', 'Agree to the organizer terms to send this listing.');
    }

    const current = await terms.currentVersion('organizer');
    await terms.accept({ userId: req.user.id, termsId: current.id, eventId: row.id, req });
    const { data: declared, error: declareError } = await supabase.from('events').update({
      content_declaration: { ...answer.answers, version: contentRule.RULE_VERSION },
      content_declared_at: new Date().toISOString(),
      content_declared_by: req.user.id,
      terms_accepted_id: current.id,
    }).eq('id', row.id).eq('status', row.status).select('id').maybeSingle();
    if (declareError) throw new Error(declareError.message);
    if (!declared) return fail(res, 409, 'CONFLICT', 'This listing changed a moment ago. Reload and try again.');

    // Every check a dashboard event passes before it is published.
    const { data: event, error: readError } = await supabase.from('events')
      .select(submission.SUBMIT_SELECT).eq('id', row.id).single();
    if (readError) throw new Error(readError.message);
    const { blockers } = await submission.blockersFor({ event, userId: req.user.id });
    if (blockers.length > 0) {
      const [first] = blockers;
      return fail(res, first.status, first.error, first.message, first.meta);
    }

    const screen = await contentReview.screenEvent(row.id);
    const spam = await spamCheck.screenEvent(row.id, { trustLevel: hostTrust.level });
    const heldForContent = screen.status === 'review';

    /**
     * Into the queue — unless an admin has switched on auto-publish for
     * trusted hosts AND this host is trusted AND both checks found nothing.
     * Then it goes live now and admins are told to look afterwards.
     */
    const live = !heldForContent
      && spam.level === 'clean'
      && Number(hostTrust.score) >= TRUSTED_AT
      && await discoverySettings.autoPublishTrusted();
    const { data, error } = await supabase.from('events').update({
      status: live ? 'published' : 'pending_review',
      rejection_reason: null,
      ...(live ? { reviewed_by: null, reviewed_at: null } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', row.id).eq('status', row.status).select(COLUMNS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fail(res, 409, 'CONFLICT', 'This listing changed a moment ago. Reload and try again.');
    if (live) publishing.refreshPublicPages(data.slug);

    publishing.inBackground('app listing review notice', publishing.notifyAppListing({
      eventId: row.id,
      origin: frontendOrigin(null),
      findings: heldForContent ? contentReview.describe(screen) : [],
      spamNotes: spamCheck.describe(spam).map((r) => `Spam check: ${r}`),
      live,
    }));
    await writeAudit(req, {
      action: live ? 'listing.published_in_app' : 'listing.submitted_in_app', targetType: 'event', targetId: row.id,
      payload: {
        heldForContent,
        findings: heldForContent ? screen.findings : [],
        spam: { score: spam.score, level: spam.level },
        trust: { score: hostTrust.score, level: hostTrust.level },
      },
    });
    return sendOk(res, { ...listing.shape(data), heldForContentCheck: heldForContent, publishedDirectly: live });
  } catch (err) {
    if (err.code === 'CONFLICT') return fail(res, 409, 'CONFLICT', err.message);
    return next(err);
  }
}

// ─── POST /me/listings/:listingId/withdraw ──────────────────────────────────
async function withdraw(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    if (row.status !== 'pending_review') return fail(res, 409, 'CONFLICT', 'This listing is not waiting for review.');
    const { data, error } = await supabase.from('events')
      .update({ status: 'draft', updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('status', 'pending_review').select(COLUMNS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fail(res, 409, 'CONFLICT', 'This listing changed a moment ago. Reload and try again.');
    return sendOk(res, listing.shape(data));
  } catch (err) {
    return next(err);
  }
}

// ─── DELETE /me/listings/:listingId ─────────────────────────────────────────
async function remove(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    if (!listing.DELETABLE.includes(row.status)) {
      return fail(res, 409, 'CONFLICT', row.status === 'published'
        ? 'This listing is live. Take it down instead.'
        : 'This listing cannot be deleted.');
    }
    // Before the delete: afterwards there is nothing left to describe.
    await writeAudit(req, {
      action: 'listing.deleted_in_app', targetType: 'event', targetId: row.id,
      payload: { title: row.title, status: row.status },
    });
    const { error } = await supabase.from('events').delete().eq('id', row.id).eq('status', row.status);
    if (error) throw new Error(error.message);
    return sendOk(res, { deleted: true });
  } catch (err) {
    return next(err);
  }
}

// ─── POST /me/listings/:listingId/take-down ─────────────────────────────────
/** A live listing comes off Eventsli (archived, as the dashboard's Archive does). */
async function takeDown(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    if (row.status !== 'published') return fail(res, 409, 'CONFLICT', 'Only a live listing can be taken down.');
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('events')
      .update({ status: 'archived', archived_at: now, archived_from: 'published', updated_at: now })
      .eq('id', row.id).eq('status', 'published').select(COLUMNS).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fail(res, 409, 'CONFLICT', 'This listing changed a moment ago. Reload and try again.');
    publishing.refreshPublicPages(data.slug);
    await writeAudit(req, {
      action: 'event.archived', targetType: 'event', targetId: row.id, payload: { from: 'published', via: 'app' },
    });
    return sendOk(res, listing.shape(data));
  } catch (err) {
    return next(err);
  }
}

// ─── POST /me/listings/:listingId/convert ───────────────────────────────────
/**
 * Sell tickets for a live listing (2026-12-05): a ticketed draft copied from
 * it, finished and sent for review on the website (services/listingConversion
 * says the whole path). The listing stays live meanwhile.
 */
async function convert(req, res, next) {
  try {
    if (needsHost(req, res)) return undefined;
    const row = await ownListing(req);
    if (!row) return notFound(res);
    const { event, reused } = await listingConversion.convert({ listingId: row.id, organizerId: row.organizer_id });
    if (!reused) {
      await writeAudit(req, {
        action: 'listing.conversion_started', targetType: 'event', targetId: event.id, payload: { from: row.id, via: 'app' },
      });
    }
    return sendOk(res, {
      eventId: event.id,
      status: event.status,
      reused,
      continueUrl: `${frontendOrigin(null)}/organizer/events/${event.id}`,
    }, { status: reused ? 200 : 201 });
  } catch (err) {
    if (err instanceof listingConversion.ConversionError) return fail(res, err.status, err.code, err.message);
    return next(err);
  }
}

module.exports = {
  start, list, get, create, update, submit, withdraw, remove, takeDown, convert, countsFor,
};
