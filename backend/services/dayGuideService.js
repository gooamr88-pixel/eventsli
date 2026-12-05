const { supabase } = require('../config/supabase');
const { addressFields } = require('../utils/venueAddress');
const contentRule = require('./contentRule');
const guide = require('../utils/dayGuide');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The Event Day guide, read and written (Live Guide plan §6).
 *
 *   forEvent(eventId, …)     the guide as the public page and the app show it
 *                            (or, for its organizer and admins, as stored)
 *   save(eventId, body, …)   the organizer's form, checked and stored
 *   dayFor(user, eventId)    everything the app's Event Day page needs, for a
 *                            person who holds a ticket to the event
 *   hide / show / removeTip  an admin taking misleading or inappropriate
 *                            words down at once (2026-12-04 review)
 *
 * A HIDDEN GUIDE is not shown to the public or to ticket holders at all — the
 * event page and the Event Day page read as if there were none — while its
 * organizer still sees it, with the reason, to put right. The organizer saving
 * again does NOT bring it back: an admin shows it again after checking.
 *
 * Ownership of the event is checked at the route (verifyEventOwner), as for
 * every other content section; every query here still filters on event_id.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * The guide, or an empty one. FAIL-SOFT: a database without the table yet
 * (migration 20270104090000 not applied) or any read error costs the guide,
 * never the event page that includes it.
 */
async function forEvent(eventId, { event = null, audience = 'public' } = {}) {
  try {
    const [{ data, error }, times] = await Promise.all([
      supabase.from('event_day_guides').select('*').eq('event_id', eventId).maybeSingle(),
      event ? Promise.resolve(event) : eventTimes(eventId),
    ]);
    if (error) throw new Error(error.message);
    if (data?.hidden_at && audience === 'public') return guide.shapeGuide(null);
    return guide.shapeGuide(data, times);
  } catch (err) {
    logger.warn({ err: err.message, eventId }, 'day guide unreadable; shown empty');
    return guide.shapeGuide(null);
  }
}

/** The event's current start and end, as shapeGuide reads them. */
async function eventTimes(eventId) {
  const { data, error } = await supabase
    .from('events').select('starts_at, ends_at').eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { startsAt: data.starts_at, endsAt: data.ends_at } : null;
}

class RuleError extends Error {
  constructor(hits) {
    const first = hits[0];
    super(`"${first.text}" can't be in the guide. Eventsli doesn't list or promote alcohol, gambling, adult content or drugs. See eventsli.com/guidelines.`);
    this.code = 'CONTENT_RULE';
    this.status = 422;
    this.hits = hits.map((h) => ({ field: h.field, text: h.text, label: h.label }));
  }
}

/**
 * The organizer's form → stored. Throws GuideError (400) for a bad field and
 * RuleError (422) for words the content rule does not allow — refused at the
 * door rather than published and taken down after a report.
 */
async function save(eventId, body, { userId, event }) {
  const row = guide.readGuideInput(body, { startsAt: event.starts_at, endsAt: event.ends_at });
  const screen = contentRule.screenEventText(guide.guideWords(row));
  if (screen.status !== 'clear') throw new RuleError(screen.hits);

  const { data, error } = await supabase
    .from('event_day_guides')
    .upsert({ event_id: eventId, ...row, updated_at: new Date().toISOString(), updated_by: userId || null }, { onConflict: 'event_id' })
    .select('*')
    .single();
  if (error) throw new Error(`could not save the event day guide: ${error.message}`);
  return guide.shapeGuide(data, { startsAt: event.starts_at, endsAt: event.ends_at });
}

const notFound = (message) => Object.assign(new Error(message), { code: 'NOT_FOUND', status: 404 });

async function storedRow(eventId) {
  const { data, error } = await supabase
    .from('event_day_guides').select('*').eq('event_id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw notFound('This event has no day guide.');
  return data;
}

/**
 * An admin takes the whole guide down, at once: the next read of the event
 * page or the Event Day page has none. The reason is shown to the organizer.
 */
async function hide(eventId, { adminId, reason }) {
  await storedRow(eventId);
  const { data, error } = await supabase
    .from('event_day_guides')
    .update({ hidden_at: new Date().toISOString(), hidden_by: adminId || null, hidden_reason: String(reason || '').trim().slice(0, 300) || null })
    .eq('event_id', eventId)
    .select('*').single();
  if (error) throw new Error(error.message);
  return guide.shapeGuide(data, await eventTimes(eventId));
}

async function show(eventId) {
  await storedRow(eventId);
  const { data, error } = await supabase
    .from('event_day_guides')
    .update({ hidden_at: null, hidden_by: null, hidden_reason: null })
    .eq('event_id', eventId)
    .select('*').single();
  if (error) throw new Error(error.message);
  return guide.shapeGuide(data, await eventTimes(eventId));
}

/**
 * One tip out, the rest kept as written — for a single misleading line where
 * hiding the whole guide would cost holders the doors time and the way in.
 * `expected` is the tip's text as the admin saw it, so a tip the organizer
 * changed or moved in the meantime is not the one removed.
 */
async function removeTip(eventId, index, { adminId, expected }) {
  const row = await storedRow(eventId);
  const tips = Array.isArray(row.tips) ? row.tips : [];
  const tip = tips[index];
  if (!tip) throw notFound('That tip is no longer there.');
  if (expected !== undefined && expected !== null && tip.text !== expected && tip.textAr !== expected) {
    throw Object.assign(new Error('The organizer changed the tips since you opened this. Reload and try again.'), { code: 'CONFLICT', status: 409 });
  }
  const { data, error } = await supabase
    .from('event_day_guides')
    .update({ tips: tips.filter((_, i) => i !== index), updated_at: new Date().toISOString(), updated_by: adminId || null })
    .eq('event_id', eventId)
    .select('*').single();
  if (error) throw new Error(error.message);
  return { guide: guide.shapeGuide(data, await eventTimes(eventId)), removed: tip };
}

/**
 * Whether this account holds a ticket to the event: an order it paid for
 * (by account, or as a guest with its verified address), or a ticket somebody
 * transferred to its address. The same three ways in as GET /tickets.
 */
async function holdsTicket(user, eventId) {
  const address = String(user?.email || '').trim().toLowerCase();
  const quoted = `"${address.replace(/["\\]/g, (c) => `\\${c}`)}"`;
  const { data: own, error } = await supabase
    .from('orders')
    .select('id')
    .eq('event_id', eventId)
    .eq('status', 'paid')
    .or(address ? `user_id.eq.${user.id},guest_email.eq.${quoted}` : `user_id.eq.${user.id}`)
    .limit(1);
  if (error) throw new Error(error.message);
  if (own?.length) return true;
  if (!address) return false;
  const { data: gift, error: giftError } = await supabase
    .from('tickets')
    .select('id')
    .eq('event_id', eventId)
    .eq('attendee_email', address)
    .gt('transfer_count', 0)
    .limit(1);
  if (giftError) throw new Error(giftError.message);
  return Boolean(gift?.length);
}

const EVENT_COLUMNS = `
  id, slug, title, status, starts_at, ends_at, timezone, cover_url, category,
  venue_name, venue_address, venue_address_line2, venue_region, venue_postal_code,
  venue_directions, city, country, venue_lat, venue_lng, organizer_id,
  organizers ( display_name ),
  event_categories ( label )
`;

/**
 * The Event Day page in one call: the event as the day needs it, the guide,
 * the schedule and the organizer. Not the tickets — the app already keeps
 * those on the phone (lib/ticketCache.ts) for the door with no signal.
 *
 * Works for a private event too: holding a ticket is the proof, so there is no
 * password to ask for. A cancelled event still answers (the page says so); an
 * unpublished one does not.
 */
async function dayFor(user, eventId) {
  const { data: event, error } = await supabase
    .from('events').select(EVENT_COLUMNS).eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  const missing = notFound('That event is not available.');
  if (!event || !['published', 'cancelled', 'completed'].includes(event.status)) throw missing;
  // 404, not 403: whether an event exists is not this caller's business unless
  // they hold a ticket to it.
  if (!(await holdsTicket(user, eventId))) throw missing;

  const [dayGuide, schedule, organizerProfile] = await Promise.all([
    // A cancelled event's tips and doors time would only mislead.
    event.status === 'cancelled' ? guide.shapeGuide(null)
      : forEvent(eventId, { event: { startsAt: event.starts_at, endsAt: event.ends_at } }),
    supabase.from('event_schedule')
      .select('id, starts_at, ends_at, title, location')
      .eq('event_id', eventId)
      .order('starts_at', { nullsFirst: false }).order('sort_order')
      .limit(60)
      .then(({ data, error: e }) => (e ? [] : (data || [])
        .filter((s) => guide.fitsDay(s.starts_at, event))
        .map((s) => ({
          id: s.id, startsAt: s.starts_at, endsAt: s.ends_at, title: s.title, location: s.location,
        }))), () => []),
    require('./organizerProfileService').linkFor(event.organizer_id).catch(() => null),
  ]);

  const organizer = Array.isArray(event.organizers) ? event.organizers[0] : event.organizers;
  const category = Array.isArray(event.event_categories) ? event.event_categories[0] : event.event_categories;
  return {
    event: {
      id: event.id,
      slug: event.slug,
      title: event.title,
      cancelled: event.status === 'cancelled',
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      timezone: event.timezone,
      coverUrl: event.cover_url,
      category: event.category,
      categoryLabel: category?.label || null,
      venue: event.venue_name,
      venueAddress: event.venue_address,
      ...addressFields(event),
      city: event.city,
      country: event.country,
      venueLocation: event.venue_lat === null || event.venue_lat === undefined
        ? null : { lat: Number(event.venue_lat), lng: Number(event.venue_lng) },
      organizer: organizer ? { name: organizer.display_name } : null,
    },
    guide: dayGuide,
    schedule,
    organizerProfile,
  };
}

module.exports = { forEvent, save, dayFor, holdsTicket, hide, show, removeTip, eventTimes, RuleError };
