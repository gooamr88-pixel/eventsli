const { supabase } = require('../config/supabase');
const { uniqueSlug } = require('../utils/slug');
const events = require('./eventService');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * FROM A FREE LISTING TO SELLING TICKETS (2026-12-05).
 *
 * A host who posted a display-only listing (from the app or the dashboard)
 * and now wants to sell tickets for the same event does NOT flip a switch on
 * the live listing. Taking money is a different promise to the public, so:
 *
 *   1. CONVERT makes a NEW ticketed draft copied from the listing — title,
 *      words, dates, venue, cover, category — linked by `converted_from`. The
 *      listing stays live exactly as it is. Asking again returns the same
 *      draft while it is open (draft, waiting or rejected).
 *   2. The host finishes it on the website: tickets, prices, payment,
 *      the terms — every check a new ticketed event passes.
 *   3. Submitting it ALWAYS waits for an admin (eventController.submitForReview
 *      holds any event with `converted_from`), whatever the approval switch.
 *   4. APPROVED: the ticketed event goes live and the listing is archived with
 *      `converted_to` set; everybody who saved the listing has the new event
 *      saved; the listing's old page answers EVENT_MOVED with the new slug.
 *      REJECTED: nothing changes for the listing.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const COPIED = `id, organizer_id, slug, title, description, category, status, listing_type, ends_at,
  timezone, starts_at, venue_name, venue_address, venue_address_line2, venue_region,
  venue_postal_code, venue_directions, venue_place_id, venue_lat, venue_lng, city, country,
  cover_url, logo_url, highlights, converted_to`;

const OPEN = ['draft', 'pending_review', 'rejected'];

class ConversionError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Why this listing cannot become a ticketed event now, or null. Pure. */
function refusal(listing, now = Date.now()) {
  if (!listing) return new ConversionError('NOT_FOUND', 'That listing does not exist.', 404);
  if (listing.listing_type !== 'display_only') {
    return new ConversionError('CONFLICT', 'This event already sells tickets.');
  }
  if (listing.converted_to) return new ConversionError('CONFLICT', 'This listing has already moved to a ticketed event.');
  if (listing.status !== 'published') {
    return new ConversionError('CONFLICT', 'Only a live listing can be turned into a ticketed event. A draft can simply be made ticketed on the website.');
  }
  if (Date.parse(listing.ends_at) <= now) return new ConversionError('CONFLICT', 'This event is over.');
  return null;
}

/** The ticketed draft's columns, from the listing. Pure, apart from the caller's financials. */
function draftFrom(listing, { slug, currency, financials }) {
  return {
    organizer_id: listing.organizer_id,
    slug,
    title: listing.title,
    description: listing.description,
    category: listing.category || 'other',
    timezone: listing.timezone,
    starts_at: listing.starts_at,
    ends_at: listing.ends_at,
    venue_name: listing.venue_name,
    venue_address: listing.venue_address,
    venue_address_line2: listing.venue_address_line2,
    venue_region: listing.venue_region,
    venue_postal_code: listing.venue_postal_code,
    venue_directions: listing.venue_directions,
    venue_place_id: listing.venue_place_id,
    venue_lat: listing.venue_lat,
    venue_lng: listing.venue_lng,
    city: listing.city,
    country: listing.country,
    currency,
    // The picture is shared by URL; its storage object stays the listing's
    // (`cover_path` null), so replacing it on the new event deletes nothing.
    cover_url: listing.cover_url,
    cover_path: null,
    logo_url: listing.logo_url,
    highlights: listing.highlights,
    ...financials,
    listing_type: 'ticketed',
    admission_type: 'general',
    purchase_mode: 'seat_only',
    accepts_stripe: false,
    accepts_manual: false,
    coming_soon: false,
    created_via: 'dashboard',
    converted_from: listing.id,
    status: 'draft',
  };
}

/**
 * Start (or resume) selling tickets for a live listing.
 * @returns {{ event: {id, slug, status}, reused: boolean }}
 */
async function convert({ listingId, organizerId }) {
  const { data: listing, error } = await supabase.from('events').select(COPIED)
    .eq('id', listingId).eq('organizer_id', organizerId).maybeSingle();
  if (error) throw new Error(error.message);
  const why = refusal(listing);
  if (why) throw why;

  const { data: open, error: openError } = await supabase.from('events').select('id, slug, status')
    .eq('converted_from', listing.id).in('status', OPEN)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (openError) throw new Error(openError.message);
  if (open) return { event: open, reused: true };

  const currency = await events.currencyForCountry(listing.country);
  const financials = await events.defaultFinancials(currency);
  const slug = await uniqueSlug(`${listing.title} tickets`, async (candidate) => {
    const { data } = await supabase.from('events').select('id').eq('slug', candidate).maybeSingle();
    return !!data;
  }, { qualifiers: { city: listing.city, year: String(listing.starts_at).slice(0, 4) } });

  const { data, error: insertError } = await supabase.from('events')
    .insert(draftFrom(listing, { slug, currency, financials }))
    .select('id, slug, status').single();
  if (insertError) throw new Error(insertError.message);
  logger.info({ listingId: listing.id, eventId: data.id }, 'listing: ticketed draft made from it');
  return { event: data, reused: false };
}

/**
 * After an admin approves an event: if it came from a listing, retire the
 * listing and carry its savers over. Best effort per step and logged — the
 * approval itself has already happened.
 */
async function completeOnApprove(eventId) {
  const { data: ev, error } = await supabase.from('events').select('id, slug, converted_from').eq('id', eventId).maybeSingle();
  if (error || !ev?.converted_from) return null;
  const now = new Date().toISOString();

  const { data: old, error: archiveError } = await supabase.from('events')
    .update({ status: 'archived', archived_at: now, archived_from: 'published', converted_to: ev.id, updated_at: now })
    .eq('id', ev.converted_from).eq('status', 'published')
    .select('id, slug').maybeSingle();
  if (archiveError) logger.error({ err: archiveError.message, eventId }, 'listing conversion: could not archive the listing');
  // Already taken down by the host: still record where it went.
  if (!old && !archiveError) {
    await supabase.from('events').update({ converted_to: ev.id }).eq('id', ev.converted_from).is('converted_to', null);
  }

  const { data: savers } = await supabase.from('saved_events').select('user_id').eq('event_id', ev.converted_from).limit(5000);
  if (savers?.length) {
    const { error: saveError } = await supabase.from('saved_events')
      .upsert(savers.map((s) => ({ user_id: s.user_id, event_id: ev.id })), { onConflict: 'user_id,event_id', ignoreDuplicates: true });
    if (saveError) logger.warn({ err: saveError.message, eventId }, 'listing conversion: could not carry saves over');
  }
  logger.info({ eventId, listingId: ev.converted_from, saves: savers?.length || 0 }, 'listing replaced by its ticketed event');
  return { listingSlug: old?.slug || null, saves: savers?.length || 0 };
}

/** The slug a moved listing now lives at, or null. */
async function movedTo(slug) {
  try {
    const { data } = await supabase.from('events').select('converted_to').eq('slug', slug)
      .not('converted_to', 'is', null).maybeSingle();
    if (!data?.converted_to) return null;
    const { data: next } = await supabase.from('events').select('slug')
      .eq('id', data.converted_to).eq('status', 'published').maybeSingle();
    return next?.slug || null;
  } catch {
    return null;
  }
}

module.exports = { convert, completeOnApprove, movedTo, refusal, draftFrom, ConversionError, OPEN };
