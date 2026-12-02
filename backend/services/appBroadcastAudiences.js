const { supabase } = require('../config/supabase');
const { fetchAll } = require('../utils/fetchAll');
const notify = require('./attendeeNotifications');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Who an app notification reaches (services/appBroadcasts.js), as account ids.
 *
 *   admin       all_app           everyone with the app on a phone
 *               upcoming_holders  everyone holding tickets for an upcoming event
 *               event_holders     people holding tickets for one event
 *               event_savers      people who saved one event
 *               event_all         both
 *               city              ticket holders of events in a city
 *               category          ticket holders of events in a category
 *   organizer   event_holders     … for one of THEIR events
 *               upcoming_holders  … for their upcoming events
 *               past_attendees    … for their events that are over
 *               org_savers        people who saved any of their events
 *               my_buyers         ticket holders of any of their events
 *
 * "Ticket holders" is always the same rule as every automatic notice: paid
 * orders, by account, plus the verified account behind a guest's address.
 * An organizer's audiences are built only from that organizer's events — the
 * promise made to the owner — and the scope check in appBroadcasts.js keeps
 * an organizer from naming an event that is not theirs.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const LOOKUP_BATCH = 200;

const AUDIENCES = {
  admin: ['all_app', 'upcoming_holders', 'event_holders', 'event_savers', 'event_all', 'city', 'category'],
  organizer: ['event_holders', 'upcoming_holders', 'past_attendees', 'org_savers', 'my_buyers'],
};
/** Audiences about one event — the only ones an "event update" may use. */
const ONE_EVENT = new Set(['event_holders', 'event_savers', 'event_all']);

const clean = (s) => String(s || '').replace(/[%_,()]/g, ' ').trim().slice(0, 120);

/** Everyone with the app on at least one phone. */
async function appUsers() {
  const rows = await fetchAll((r, first) => supabase.from('push_devices')
    .select('user_id', first ? { count: 'exact' } : undefined)
    .is('disabled_at', null).order('token').range(r.from, r.to), { what: 'push_devices' });
  return new Set(rows.map((r) => r.user_id));
}

/** Ticket holders of several events. */
async function holdersOf(eventIds) {
  const ids = new Set();
  const guests = [];
  for (let i = 0; i < eventIds.length; i += LOOKUP_BATCH) {
    const chunk = eventIds.slice(i, i + LOOKUP_BATCH);
    // eslint-disable-next-line no-await-in-loop
    const orders = await fetchAll((r, first) => supabase.from('orders')
      .select('id, user_id, guest_email', first ? { count: 'exact' } : undefined)
      .in('event_id', chunk).eq('status', 'paid').order('id').range(r.from, r.to), { what: 'orders' });
    for (const o of orders) {
      if (o.user_id) ids.add(o.user_id);
      else if (o.guest_email) guests.push(o.guest_email);
    }
  }
  for (const id of await notify.accountsByEmail(guests)) ids.add(id);
  return ids;
}

/** People who saved any of several events. */
async function saversOf(eventIds) {
  const ids = new Set();
  for (let i = 0; i < eventIds.length; i += LOOKUP_BATCH) {
    const chunk = eventIds.slice(i, i + LOOKUP_BATCH);
    // eslint-disable-next-line no-await-in-loop
    const rows = await fetchAll((r, first) => supabase.from('saved_events')
      .select('user_id, event_id', first ? { count: 'exact' } : undefined)
      .in('event_id', chunk).order('user_id').order('event_id').range(r.from, r.to), { what: 'saved_events' });
    for (const s of rows) ids.add(s.user_id);
  }
  return ids;
}

/**
 * Event ids by a filter. `when`: 'upcoming' (not over), 'past' (over), or
 * any. Upcoming means it has not ENDED (or, without an end, not started), so
 * tonight's show still counts.
 */
async function eventIds({ organizerId = null, city = null, category = null, when = null, now = new Date() }) {
  const iso = now.toISOString();
  const rows = await fetchAll((r, first) => {
    let q = supabase.from('events').select('id, starts_at, ends_at', first ? { count: 'exact' } : undefined);
    if (organizerId) q = q.eq('organizer_id', organizerId);
    if (city) q = q.ilike('city', clean(city));
    if (category) q = q.eq('category', category);
    if (when === 'upcoming') q = q.eq('status', 'published').or(`ends_at.gte.${iso},and(ends_at.is.null,starts_at.gte.${iso})`);
    if (when === 'past') q = q.or(`ends_at.lt.${iso},and(ends_at.is.null,starts_at.lt.${iso})`);
    return q.order('id').range(r.from, r.to);
  }, { what: 'events' });
  return rows.map((e) => e.id);
}

/** The account ids an audience means. `organizerId` scopes an organizer's own audiences. */
async function audienceUsers(audience, { organizerId = null } = {}) {
  switch (audience.type) {
    case 'all_app': return appUsers();
    case 'upcoming_holders': return holdersOf(await eventIds({ organizerId, when: 'upcoming' }));
    case 'event_holders': return notify.ticketHolders(audience.eventId);
    case 'event_savers': return notify.savers(audience.eventId);
    case 'event_all': return new Set([...await notify.ticketHolders(audience.eventId), ...await notify.savers(audience.eventId)]);
    case 'city': return holdersOf(await eventIds({ city: audience.city }));
    case 'category': return holdersOf(await eventIds({ category: audience.category }));
    case 'past_attendees': return holdersOf(await eventIds({ organizerId, when: 'past' }));
    case 'org_savers': return saversOf(await eventIds({ organizerId }));
    case 'my_buyers': return holdersOf(await eventIds({ organizerId }));
    default: throw Object.assign(new Error('Choose who gets it.'), { status: 400, code: 'VALIDATION_ERROR' });
  }
}

/** Which of these accounts have the app on a phone. */
async function withApp(userIds) {
  const ids = [...userIds];
  const out = new Set();
  for (let i = 0; i < ids.length; i += LOOKUP_BATCH) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabase.from('push_devices')
      .select('user_id').in('user_id', ids.slice(i, i + LOOKUP_BATCH)).is('disabled_at', null);
    if (error) throw new Error(error.message);
    for (const d of data || []) out.add(d.user_id);
  }
  return out;
}

/**
 * NEWS & OFFERS go only to people who said yes in the app (Apple 4.5.4), and
 * to each of them at most once a rolling day across every sender — so an
 * admin and three organizers cannot turn one phone into a billboard.
 */
async function offerEligible(userIds, now = new Date()) {
  const ids = [...userIds];
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const ok = new Set();
  for (let i = 0; i < ids.length; i += LOOKUP_BATCH) {
    const chunk = ids.slice(i, i + LOOKUP_BATCH);
    // eslint-disable-next-line no-await-in-loop
    const [{ data: yes, error: e1 }, { data: recent, error: e2 }] = await Promise.all([
      supabase.from('profiles').select('id').in('id', chunk).eq('offers_push_opt_in', true),
      supabase.from('user_notifications').select('user_id').in('user_id', chunk).eq('kind', 'offer').gte('created_at', since),
    ]);
    if (e1) throw new Error(e1.message);
    if (e2) throw new Error(e2.message);
    const hadOne = new Set((recent || []).map((r) => r.user_id));
    for (const p of yes || []) if (!hadOne.has(p.id)) ok.add(p.id);
  }
  return ok;
}

module.exports = { AUDIENCES, ONE_EVENT, audienceUsers, withApp, offerEligible };
