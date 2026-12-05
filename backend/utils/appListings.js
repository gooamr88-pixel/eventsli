/**
 * LISTINGS POSTED FROM THE ATTENDEE APP (2026-12-05) — the rules, pure.
 *
 * Somebody in the phone app can post an event to be SHOWN on Eventsli: a
 * display-only listing, no tickets. Anything that sells tickets is created on
 * the website. These are the decisions the API makes about such a listing,
 * kept free of the database so each one is tested on its own
 * (test/appListings.test.js).
 *
 * WHY THE LIMITS. The dashboard is used by organizers who set up a brand and
 * usually payments; the app is in the hands of everyone. A listing costs us a
 * person's review, so the app caps how much one account can put in front of
 * the reviewers, and how much it can have live at once:
 *
 *   NEW_PER_DAY     new listings in any 24 hours
 *   WAITING         sent for review and not yet decided, at once
 *   LIVE            published and not yet over, at once
 *
 * Every app listing waits for an admin before it appears (not "publish first,
 * review after" as the dashboard can be set to), and the content rule screens
 * it on the way in exactly as it does a dashboard event.
 */

const { zonedToUtcIso, localParts } = require('./zonedTime');

const LIMITS = Object.freeze({
  NEW_PER_DAY: 5,
  WAITING: 3,
  LIVE: 10,
  /** The earliest start, from now: a reviewer needs time to look at it. */
  MIN_LEAD_MINUTES: 60,
  /** How far ahead a listing may be. */
  MAX_AHEAD_DAYS: 365,
  /** A listing may run several days (a festival, a fair), not for months. */
  MAX_DAYS_LONG: 14,
  TITLE: { min: 3, max: 120 },
  DESCRIPTION: { min: 20, max: 3000 },
});

/** Where the app may edit a listing. A live one is changed on the website (it goes through change review). */
const EDITABLE = Object.freeze(['draft', 'rejected', 'pending_review']);
/** What the app may delete. Nothing was ever sold on a listing, but a live page is taken down, not deleted. */
const DELETABLE = Object.freeze(['draft', 'rejected', 'pending_review']);
/** What may be sent for review. */
const SUBMITTABLE = Object.freeze(['draft', 'rejected']);

const DAY = 86_400_000;

/**
 * The start and end typed on the phone, as the venue's clock reads them, into
 * instants — with every refusal a person can act on.
 *
 * @param {{startLocal:string, endLocal:string, timeZone:string, now?:Date}} input
 * @returns {{ok:true, startsAt:string, endsAt:string} | {ok:false, message:string, field:string}}
 */
function resolveTimes({ startLocal, endLocal, timeZone, now = new Date() }) {
  const startsAt = zonedToUtcIso(startLocal, timeZone);
  if (!startsAt) return { ok: false, field: 'startLocal', message: 'Choose a start date and time.' };
  const endsAt = zonedToUtcIso(endLocal, timeZone);
  if (!endsAt) return { ok: false, field: 'endLocal', message: 'Choose an end date and time.' };

  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (end <= start) return { ok: false, field: 'endLocal', message: 'The event must end after it starts.' };
  if (start < now.getTime() + LIMITS.MIN_LEAD_MINUTES * 60_000) {
    return { ok: false, field: 'startLocal', message: 'The event has to start at least an hour from now.' };
  }
  if (start > now.getTime() + LIMITS.MAX_AHEAD_DAYS * DAY) {
    return { ok: false, field: 'startLocal', message: 'Listings can be up to a year ahead.' };
  }
  if (end - start > LIMITS.MAX_DAYS_LONG * DAY) {
    return { ok: false, field: 'endLocal', message: `A listing can run for up to ${LIMITS.MAX_DAYS_LONG} days.` };
  }
  return { ok: true, startsAt, endsAt };
}

/**
 * May this account make another listing now?
 * @param {{newToday:number, waiting:number, live:number}} counts
 * @param {object} [L]  this host's limits (trustScore.limitsFor); LIMITS by default
 */
function canCreate(counts, L = LIMITS) {
  if ((counts.newToday || 0) >= L.NEW_PER_DAY) {
    return {
      ok: false,
      message: `You can post up to ${L.NEW_PER_DAY} new events a day. Try again tomorrow.`,
    };
  }
  if ((counts.live || 0) >= L.LIVE) {
    return {
      ok: false,
      message: `You have ${L.LIVE} listings live already. Post more once some of them are over, or take one down.`,
    };
  }
  return { ok: true };
}

/** May this account send one more listing for review now? */
function canSubmit(counts, L = LIMITS) {
  if ((counts.waiting || 0) >= L.WAITING) {
    return {
      ok: false,
      message: `You have ${L.WAITING} events waiting for review. Send this one once we have looked at those.`,
    };
  }
  if ((counts.live || 0) >= L.LIVE) {
    return { ok: false, message: `You have ${L.LIVE} listings live already. Take one down to send another.` };
  }
  return { ok: true };
}

/** What a listing's status means to the person who posted it. */
function stage(row, now = new Date()) {
  const over = row.ends_at && Date.parse(row.ends_at) < now.getTime();
  // Replaced by its ticketed event (services/listingConversion.js).
  if (row.converted_to) return 'moved';
  switch (row.status) {
    case 'draft': return 'draft';
    case 'pending_review': return 'waiting';
    case 'rejected': return 'declined';
    case 'published': return over ? 'over' : 'live';
    case 'completed': return 'over';
    case 'archived': return 'removed';
    case 'suspended': return 'suspended';
    case 'cancelled': return 'removed';
    default: return 'draft';
  }
}

/** One listing, as the app reads it. Times also come back on the venue's clock, for editing. */
function shape(row, now = new Date()) {
  const start = localParts(row.starts_at, row.timezone);
  const end = localParts(row.ends_at, row.timezone);
  const s = stage(row, now);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description || '',
    category: row.category,
    status: row.status,
    stage: s,
    canEdit: EDITABLE.includes(row.status),
    canDelete: DELETABLE.includes(row.status),
    canSubmit: SUBMITTABLE.includes(row.status),
    canTakeDown: row.status === 'published',
    // Selling tickets (2026-12-05): a live listing may start a ticketed
    // version; `ticketDraft` is the one already started, if any.
    canSellTickets: s === 'live',
    ticketDraft: row.ticketDraft || null,
    // Shown only where it explains the stage.
    rejectionReason: row.status === 'rejected' ? row.rejection_reason || null : null,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timezone: row.timezone,
    startLocal: start ? start.local : null,
    endLocal: end ? end.local : null,
    venueName: row.venue_name || null,
    venueAddress: row.venue_address || null,
    city: row.city || null,
    country: row.country,
    venuePlaceId: row.venue_place_id || null,
    venueLat: row.venue_lat ?? null,
    venueLng: row.venue_lng ?? null,
    coverUrl: row.cover_url || null,
    createdAt: row.created_at,
  };
}

/**
 * The editable fields of a create/update body, as columns. Only what was sent
 * on an update; a blank optional text is stored as null.
 */
function columnsFrom(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  if (!partial || has('title')) out.title = String(body.title || '').trim();
  if (!partial || has('description')) out.description = String(body.description || '').trim();
  if (!partial || has('category')) out.category = body.category;
  if (!partial || has('city')) out.city = text(body.city);
  if (!partial || has('venueName')) out.venue_name = text(body.venueName);
  if (!partial || has('venueAddress')) out.venue_address = text(body.venueAddress);
  if (!partial || has('venuePlaceId')) out.venue_place_id = text(body.venuePlaceId);
  if (!partial || has('venueLat') || has('venueLng')) {
    const lat = Number(body.venueLat);
    const lng = Number(body.venueLng);
    const both = body.venueLat !== null && body.venueLng !== null
      && body.venueLat !== undefined && body.venueLng !== undefined
      && body.venueLat !== '' && body.venueLng !== ''
      && Number.isFinite(lat) && Number.isFinite(lng);
    // Both or neither (venue_coords_together).
    out.venue_lat = both ? lat : null;
    out.venue_lng = both ? lng : null;
  }
  return out;
}

module.exports = {
  LIMITS, EDITABLE, DELETABLE, SUBMITTABLE, resolveTimes, canCreate, canSubmit, stage, shape, columnsFrom,
};
