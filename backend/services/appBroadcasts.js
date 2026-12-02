const { supabase } = require('../config/supabase');
const logger = require('../utils/logger');
const { fetchAll } = require('../utils/fetchAll');
const notify = require('./attendeeNotifications');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * APP NOTIFICATIONS SENT BY HAND (owner, 2026-12-02: admin + organizer).
 *
 * An admin or an organizer writes a title and a short message, picks who gets
 * it, optionally an event a tap opens, and sends it now or at a time. Each
 * person gets an inbox row (kind 'broadcast') and a push on every phone they
 * are signed in on — through attendeeNotifications.deliver, so it follows the
 * same rules as every automatic notice: written once per person (dedupe key
 * `broadcast:<id>`), pushed only when the row was new, dead tokens retired.
 *
 * WHO CAN REACH WHOM
 *
 *   admin       all_app        everyone with the app on a phone
 *               event_holders  people holding tickets for an event
 *               event_savers   people who saved an event
 *               event_all      both
 *               city           people holding tickets for events in a city
 *   organizer   event_holders  … for one of THEIR events
 *               my_buyers      people holding tickets for any of their events
 *
 * An organizer reaches only their own buyers — the promise made to the owner
 * — and at most ORGANIZER_DAILY_LIMIT messages a rolling 24 hours, so
 * nobody's phone becomes a billboard. Everything an admin sends is audited by
 * the controller.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ORGANIZER_DAILY_LIMIT = 3;
const MAX_SCHEDULE_DAYS = 30;
const TITLE_MAX = 65;
const BODY_MAX = 240;
const LOOKUP_BATCH = 200;

const AUDIENCES = {
  admin: ['all_app', 'event_holders', 'event_savers', 'event_all', 'city'],
  organizer: ['event_holders', 'my_buyers'],
};
const NEEDS_EVENT = new Set(['event_holders', 'event_savers', 'event_all']);

function fail(status, error, message) {
  const err = new Error(message);
  err.status = status;
  err.code = error;
  err.expose = true;
  return err;
}

// ─── Audiences ─────────────────────────────────────────────────────────────

/** Everyone with the app on at least one phone. */
async function appUsers() {
  const rows = await fetchAll((r, first) => supabase.from('push_devices')
    .select('user_id', first ? { count: 'exact' } : undefined)
    .is('disabled_at', null).order('token').range(r.from, r.to), { what: 'push_devices' });
  return new Set(rows.map((r) => r.user_id));
}

/** Ticket holders of several events: accounts, plus verified accounts behind guest addresses. */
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

async function organizerEventIds(organizerId) {
  const rows = await fetchAll((r, first) => supabase.from('events')
    .select('id', first ? { count: 'exact' } : undefined)
    .eq('organizer_id', organizerId).order('id').range(r.from, r.to), { what: 'events' });
  return rows.map((e) => e.id);
}

async function cityEventIds(city) {
  const safe = String(city || '').replace(/[%_,()]/g, ' ').trim();
  if (!safe) return [];
  const rows = await fetchAll((r, first) => supabase.from('events')
    .select('id', first ? { count: 'exact' } : undefined)
    .ilike('city', safe).order('id').range(r.from, r.to), { what: 'events' });
  return rows.map((e) => e.id);
}

/** The account ids an audience means. */
async function audienceUsers(audience, { organizerId = null } = {}) {
  switch (audience.type) {
    case 'all_app': return appUsers();
    case 'event_holders': return notify.ticketHolders(audience.eventId);
    case 'event_savers': return notify.savers(audience.eventId);
    case 'event_all': return new Set([...await notify.ticketHolders(audience.eventId), ...await notify.savers(audience.eventId)]);
    case 'city': return holdersOf(await cityEventIds(audience.city));
    case 'my_buyers': return holdersOf(await organizerEventIds(organizerId));
    default: throw fail(400, 'VALIDATION_ERROR', 'Choose who gets it.');
  }
}

/** How many of these accounts have the app on a phone (so a push reaches them now). */
async function countWithApp(userIds) {
  const ids = [...userIds];
  const withApp = new Set();
  for (let i = 0; i < ids.length; i += LOOKUP_BATCH) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabase.from('push_devices')
      .select('user_id').in('user_id', ids.slice(i, i + LOOKUP_BATCH)).is('disabled_at', null);
    if (error) throw new Error(error.message);
    for (const d of data || []) withApp.add(d.user_id);
  }
  return withApp.size;
}

// ─── Checks ────────────────────────────────────────────────────────────────

async function loadEvent(eventId) {
  if (!eventId) return null;
  const { data, error } = await supabase.from('events')
    .select('id, slug, title, starts_at, city, status, organizer_id').eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * The audience and tap target, checked against who is asking. Returns the
 * clean audience and the tap event (or null).
 */
async function checkScope(scope, { audience, eventId }) {
  const type = audience?.type;
  if (!AUDIENCES[scope.sender].includes(type)) throw fail(400, 'VALIDATION_ERROR', 'Choose who gets it.');
  const clean = { type };
  if (NEEDS_EVENT.has(type)) {
    const ev = await loadEvent(audience.eventId);
    if (!ev) throw fail(400, 'VALIDATION_ERROR', 'Choose the event.');
    if (scope.sender === 'organizer' && ev.organizer_id !== scope.organizerId) throw fail(404, 'NOT_FOUND', 'That event is not one of yours.');
    clean.eventId = ev.id;
  }
  if (type === 'city') {
    const city = String(audience.city || '').trim().slice(0, 120);
    if (!city) throw fail(400, 'VALIDATION_ERROR', 'Choose the city.');
    clean.city = city;
  }
  // What a tap opens: the one asked for, else the audience's own event.
  const tapId = eventId || clean.eventId || null;
  const tap = tapId ? await loadEvent(tapId) : null;
  if (tapId && !tap) throw fail(400, 'VALIDATION_ERROR', 'That event no longer exists.');
  if (tap && scope.sender === 'organizer' && tap.organizer_id !== scope.organizerId) throw fail(404, 'NOT_FOUND', 'That event is not one of yours.');
  return { audience: clean, tap };
}

function checkWords({ title, body }) {
  const t = String(title || '').trim();
  const b = String(body || '').trim();
  if (!t || t.length > TITLE_MAX) throw fail(400, 'VALIDATION_ERROR', `The title needs 1 to ${TITLE_MAX} characters.`);
  if (!b || b.length > BODY_MAX) throw fail(400, 'VALIDATION_ERROR', `The message needs 1 to ${BODY_MAX} characters.`);
  return { title: t, body: b };
}

function checkWhen(scheduledAt, now = new Date()) {
  if (!scheduledAt) return null;
  const at = new Date(scheduledAt);
  if (Number.isNaN(at.getTime())) throw fail(400, 'VALIDATION_ERROR', 'That send time is not valid.');
  // A time already gone is a mistake (a page left open, a wrong day), never
  // "send now": that would reach the whole audience unasked (review, 2026-12-02).
  if (at.getTime() < now.getTime() - 60_000) throw fail(400, 'VALIDATION_ERROR', 'That time has passed. Choose a later time, or send it now.');
  if (at.getTime() <= now.getTime() + 60_000) return null; // within a minute either way: now
  if (at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) throw fail(400, 'VALIDATION_ERROR', `Schedule it within ${MAX_SCHEDULE_DAYS} days.`);
  return at.toISOString();
}

/**
 * An organizer's notifications that count toward today's limit, oldest first:
 * the last 24 hours, except cancelled ones and ones that failed on our side.
 */
async function countedInLastDay(organizerId, now = new Date()) {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const { data, error } = await supabase.from('app_broadcasts')
    .select('id, created_at')
    .eq('organizer_id', organizerId).not('status', 'in', '(cancelled,failed)').gte('created_at', since)
    .order('created_at', { ascending: true }).order('id', { ascending: true })
    .limit(50);
  if (error) throw new Error(error.message);
  return data || [];
}

async function sentInLastDay(organizerId, now = new Date()) {
  return (await countedInLastDay(organizerId, now)).length;
}

// ─── The API's verbs ───────────────────────────────────────────────────────

/** "240 people · 180 with the app": before anything is sent. */
async function preview(scope, input) {
  const { audience } = await checkScope(scope, input);
  const users = await audienceUsers(audience, { organizerId: scope.organizerId });
  return { people: users.size, withApp: await countWithApp(users) };
}

async function create(scope, input, userId) {
  const words = checkWords(input);
  const { audience, tap } = await checkScope(scope, input);
  const at = checkWhen(input.scheduledAt);
  if (scope.sender === 'organizer') {
    const used = await sentInLastDay(scope.organizerId);
    if (used >= ORGANIZER_DAILY_LIMIT) {
      throw fail(429, 'RATE_LIMITED', `You can send ${ORGANIZER_DAILY_LIMIT} app notifications a day. Try again tomorrow.`);
    }
  }
  const { data, error } = await supabase.from('app_broadcasts').insert({
    sender_type: scope.sender,
    organizer_id: scope.sender === 'organizer' ? scope.organizerId : null,
    created_by: userId || null,
    ...words,
    audience,
    event_id: tap?.id || null,
    status: 'scheduled',
    scheduled_at: at || new Date().toISOString(),
  }).select('*').single();
  if (error) throw new Error(error.message);
  // The count above and the insert are two steps, so two sends at the same
  // moment could both pass it. Checked again now that this row exists: by
  // age, only the first ORGANIZER_DAILY_LIMIT stand, the rest are cancelled
  // before anything is sent — whichever request runs this last (review).
  if (scope.sender === 'organizer') {
    const counted = await countedInLastDay(scope.organizerId);
    const place = counted.findIndex((b) => b.id === data.id);
    if (place >= ORGANIZER_DAILY_LIMIT) {
      await supabase.from('app_broadcasts').update({ status: 'cancelled' }).eq('id', data.id).eq('status', 'scheduled');
      throw fail(429, 'RATE_LIMITED', `You can send ${ORGANIZER_DAILY_LIMIT} app notifications a day. Try again tomorrow.`);
    }
  }
  // Now: sent in the background — a large audience takes a while, and the
  // page shows "Sending…" until the list is reloaded.
  if (!at) setImmediate(() => { send(data.id).catch(() => undefined); });
  return shape(data, tap);
}

/**
 * Send one broadcast. Claims it first (scheduled → sending), so the scheduler
 * and a "send now" can never both send it. Never throws.
 */
async function send(id) {
  const { data: row, error } = await supabase.from('app_broadcasts')
    .update({ status: 'sending' }).eq('id', id).eq('status', 'scheduled').select('*').maybeSingle();
  if (error || !row) return null;
  try {
    const tap = row.event_id ? await loadEvent(row.event_id) : null;
    const users = await audienceUsers(row.audience, { organizerId: row.organizer_id });
    const items = [...users].map((userId) => ({
      userId, kind: 'broadcast', eventId: tap?.id || null, dedupeKey: `broadcast:${row.id}`, title: row.title, body: row.body,
    }));
    const { created, pushed, failed } = await notify.deliver(items, { extra: tap?.slug ? { eventSlug: tap.slug } : null });
    // `deliver` never throws, so a refused inbox write (or notifications
    // switched off) comes back as a reason — never "Sent · 0 reached" (review).
    if (failed && items.length) {
      logger.error({ broadcast: row.id, reason: failed, recipients: created }, 'app broadcast failed');
      await supabase.from('app_broadcasts').update({ status: 'failed', recipients: created, pushed, error: String(failed).slice(0, 500) }).eq('id', row.id);
      return null;
    }
    await supabase.from('app_broadcasts').update({
      status: 'sent', sent_at: new Date().toISOString(), recipients: created, pushed,
    }).eq('id', row.id);
    logger.info({ broadcast: row.id, recipients: created, pushed }, 'app broadcast sent');
    return { created, pushed };
  } catch (err) {
    logger.error({ err: err.message, broadcast: row.id }, 'app broadcast failed');
    await supabase.from('app_broadcasts').update({ status: 'failed', error: String(err.message).slice(0, 500) }).eq('id', row.id);
    return null;
  }
}

/** The scheduler's job: every broadcast whose time has come. */
async function sendDue(now = new Date()) {
  const { data, error } = await supabase.from('app_broadcasts')
    .select('id').eq('status', 'scheduled').lte('scheduled_at', now.toISOString())
    .order('scheduled_at').limit(20);
  if (error) throw new Error(error.message);
  let sent = 0;
  for (const b of data || []) {
    // eslint-disable-next-line no-await-in-loop
    if (await send(b.id)) sent += 1;
  }
  return sent;
}

async function cancel(scope, id) {
  let q = supabase.from('app_broadcasts').update({ status: 'cancelled' }).eq('id', id).eq('status', 'scheduled');
  if (scope.sender === 'organizer') q = q.eq('organizer_id', scope.organizerId);
  const { data, error } = await q.select('id').maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw fail(409, 'CONFLICT', 'Only a scheduled notification that has not gone out can be cancelled.');
  return { cancelled: true };
}

async function list(scope) {
  let q = supabase.from('app_broadcasts').select('*').order('created_at', { ascending: false }).limit(100);
  q = scope.sender === 'organizer' ? q.eq('organizer_id', scope.organizerId) : q;
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const eventIds = [...new Set((data || []).flatMap((b) => [b.event_id, b.audience?.eventId]).filter(Boolean))];
  const events = new Map();
  if (eventIds.length) {
    const { data: evs } = await supabase.from('events').select('id, slug, title').in('id', eventIds);
    for (const e of evs || []) events.set(e.id, e);
  }
  const orgIds = [...new Set((data || []).map((b) => b.organizer_id).filter(Boolean))];
  const orgs = new Map();
  if (scope.sender === 'admin' && orgIds.length) {
    const { data: os } = await supabase.from('organizers').select('id, display_name').in('id', orgIds);
    for (const o of os || []) orgs.set(o.id, o.display_name);
  }
  const usedToday = scope.sender === 'organizer' ? await sentInLastDay(scope.organizerId) : null;
  return {
    items: (data || []).map((b) => ({
      ...shape(b, events.get(b.event_id) || null),
      audienceEvent: events.get(b.audience?.eventId)?.title || null,
      organizerName: orgs.get(b.organizer_id) || null,
    })),
    limit: scope.sender === 'organizer' ? { perDay: ORGANIZER_DAILY_LIMIT, used: usedToday } : null,
  };
}

/** Events to pick from: an organizer's own, or (admin) any by name. */
async function events(scope, q = '') {
  let query = supabase.from('events').select('id, slug, title, starts_at, city, status')
    .order('starts_at', { ascending: false }).limit(50);
  if (scope.sender === 'organizer') query = query.eq('organizer_id', scope.organizerId);
  else query = query.in('status', ['published', 'completed', 'cancelled']);
  const safe = String(q || '').replace(/[%_,()]/g, ' ').trim().slice(0, 80);
  if (safe) query = query.ilike('title', `%${safe}%`);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data || []).map((e) => ({ id: e.id, slug: e.slug, title: e.title, startsAt: e.starts_at, city: e.city, status: e.status }));
}

function shape(b, tap) {
  return {
    id: b.id,
    sender: b.sender_type,
    title: b.title,
    body: b.body,
    audience: b.audience,
    event: tap ? { id: tap.id, slug: tap.slug, title: tap.title } : null,
    status: b.status,
    scheduledAt: b.scheduled_at,
    sentAt: b.sent_at,
    recipients: b.recipients,
    pushed: b.pushed,
    error: b.status === 'failed' ? 'It could not be sent. Try again, or contact support.' : null,
    createdAt: b.created_at,
  };
}

module.exports = {
  preview, create, send, sendDue, cancel, list, events,
  // For tests.
  checkWords, checkWhen, AUDIENCES, ORGANIZER_DAILY_LIMIT, TITLE_MAX, BODY_MAX,
};
