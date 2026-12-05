const { supabase } = require('../config/supabase');
const logger = require('../utils/logger');
const notify = require('./attendeeNotifications');
const { AUDIENCES, ONE_EVENT, audienceUsers, withApp, offerEligible } = require('./appBroadcastAudiences');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * APP NOTIFICATIONS SENT BY HAND (owner, 2026-12-02: admin + organizer; then
 * "too basic" → results, test send, offers opt-in, templates and tap actions,
 * more audiences).
 *
 * An admin or an organizer writes a title and a short message, chooses
 *
 *   · its KIND — an EVENT UPDATE (about one event: "doors open at 8") goes to
 *     everyone that event's audience holds; NEWS & OFFERS go only to people
 *     who opted in in the app, at most one a day per person across every
 *     sender (Apple's App Review Guideline 4.5.4: promotional push needs the
 *     person's yes and a way to say no);
 *   · WHO gets it (appBroadcastAudiences.js);
 *   · what a TAP does — open the inbox, an event, My Tickets, the organizer's
 *     page, or (admin only) a web link;
 *   · WHEN — now, or up to 30 days ahead; a time already gone is refused.
 *
 * Each person gets an inbox row and a push on every phone they are signed in
 * on, through attendeeNotifications.deliver: written once per person (dedupe
 * `broadcast:<id>`), pushed only when new, dead tokens retired. The row keeps
 * `broadcast_id`, and the app reports a tap (`opened_at`), so the history
 * shows sent, phones and opened. "Send me a test" sends it to the sender's
 * own phones first.
 *
 * Organizers: only their own people (scope checks below), at most
 * ORGANIZER_DAILY_LIMIT in any 24 hours, counted by when they go out
 * (cancelled ones and ones that reached nobody don't count). A new one is
 * saved HELD and re-checked before it can be sent, so two at once cannot
 * make a fourth.
 * Admin sends are audited by the controller.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ORGANIZER_DAILY_LIMIT = 3;
const MAX_SCHEDULE_DAYS = 30;
const TITLE_MAX = 65;
const BODY_MAX = 240;
const KINDS = ['update', 'offer'];
const ACTIONS = {
  admin: ['inbox', 'event', 'tickets', 'organizer', 'url'],
  organizer: ['inbox', 'event', 'tickets', 'organizer'],
};
/** Results are counted for this many of the newest sent notifications. */
const RESULTS_FOR = 30;
/** A send left "sending" this long was cut off (a restart) and is resumed. */
const RESUME_AFTER_MS = 30 * 60_000;
const MAX_ATTEMPTS = 3;
/** An event update may still go out this long after its event ended (lost property, thanks). */
const UPDATE_GRACE_MS = 48 * 3_600_000;

function fail(status, error, message) {
  const err = new Error(message);
  err.status = status;
  err.code = error;
  err.expose = true;
  return err;
}

// ─── Checks ────────────────────────────────────────────────────────────────

async function loadEvent(eventId) {
  if (!eventId) return null;
  const { data, error } = await supabase.from('events')
    .select('id, slug, title, starts_at, ends_at, city, status, organizer_id').eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Over for event updates: ended (or, without an end, started) more than
 * UPDATE_GRACE_MS ago. An "update" about it after that is a promotion to its
 * past buyers, which needs their yes to news & offers (Apple 4.5.4).
 */
function eventOver(ev, now = new Date()) {
  const end = new Date(ev.ends_at || ev.starts_at || 0).getTime();
  return end < now.getTime() - UPDATE_GRACE_MS;
}

async function loadOrganizer(organizerId) {
  if (!organizerId) return null;
  const { data, error } = await supabase.from('organizers').select('id, slug, display_name').eq('id', organizerId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function ownEvent(scope, ev) {
  if (scope.sender === 'organizer' && ev && ev.organizer_id !== scope.organizerId) throw fail(404, 'NOT_FOUND', 'That event is not one of yours.');
}

/** The audience, checked against who is asking and the kind of message. */
async function checkAudience(scope, { audience, kind }) {
  const type = audience?.type;
  if (!AUDIENCES[scope.sender].includes(type)) throw fail(400, 'VALIDATION_ERROR', 'Choose who gets it.');
  if (kind === 'update' && !ONE_EVENT.has(type)) {
    throw fail(400, 'VALIDATION_ERROR', 'An event update goes to the people of one event. For anyone else, send it as news & offers.');
  }
  const out = { type };
  let event = null;
  if (ONE_EVENT.has(type)) {
    event = await loadEvent(audience.eventId);
    if (!event) throw fail(400, 'VALIDATION_ERROR', 'Choose the event.');
    ownEvent(scope, event);
    if (kind === 'update' && eventOver(event)) {
      throw fail(400, 'VALIDATION_ERROR', 'This event is over, so this is no longer an event update. Send it as news & offers: it then reaches only people who said yes to them.');
    }
    out.eventId = event.id;
  }
  if (type === 'city') {
    out.city = String(audience.city || '').trim().slice(0, 120);
    if (!out.city) throw fail(400, 'VALIDATION_ERROR', 'Choose the city.');
  }
  if (type === 'category') {
    out.category = String(audience.category || '').trim().slice(0, 60);
    if (!out.category) throw fail(400, 'VALIDATION_ERROR', 'Choose the category.');
  }
  return { audience: out, event };
}

/**
 * What a tap does, resolved now into what the phone needs (a slug, a URL), so
 * the push and the inbox agree. `audienceEvent` is the default event to open.
 */
async function checkAction(scope, action, audienceEvent) {
  const type = action?.type || (audienceEvent ? 'event' : 'inbox');
  if (!ACTIONS[scope.sender].includes(type)) throw fail(400, 'VALIDATION_ERROR', 'Choose what a tap opens.');
  if (type === 'inbox' || type === 'tickets') return { action: { type }, event: null };
  if (type === 'event') {
    const ev = action?.eventId ? await loadEvent(action.eventId) : audienceEvent;
    if (!ev) throw fail(400, 'VALIDATION_ERROR', 'Choose the event a tap opens.');
    ownEvent(scope, ev);
    return { action: { type, eventId: ev.id, eventSlug: ev.slug }, event: ev };
  }
  if (type === 'organizer') {
    // An organizer's own page; an admin opens the page of the event's organizer.
    let orgId = scope.organizerId;
    if (scope.sender === 'admin') {
      const ev = action?.eventId ? await loadEvent(action.eventId) : audienceEvent;
      if (!ev) throw fail(400, 'VALIDATION_ERROR', 'Choose an event — a tap opens its organizer’s page.');
      orgId = ev.organizer_id;
    }
    const org = await loadOrganizer(orgId);
    if (!org?.slug) throw fail(400, 'VALIDATION_ERROR', 'That organizer has no public page yet.');
    return { action: { type, organizerId: org.id, organizerSlug: org.slug }, event: null };
  }
  // url — admin only (ACTIONS); https, a real host, nothing else.
  let url;
  try { url = new URL(String(action?.url || '').trim()); } catch { url = null; }
  if (!url || url.protocol !== 'https:' || !url.hostname.includes('.') || String(url).length > 500) {
    throw fail(400, 'VALIDATION_ERROR', 'Enter a web address that starts with https://');
  }
  return { action: { type, url: url.toString() }, event: null };
}

function checkWords({ title, body }) {
  const t = String(title || '').trim();
  const b = String(body || '').trim();
  if (!t || t.length > TITLE_MAX) throw fail(400, 'VALIDATION_ERROR', `The title needs 1 to ${TITLE_MAX} characters.`);
  if (!b || b.length > BODY_MAX) throw fail(400, 'VALIDATION_ERROR', `The message needs 1 to ${BODY_MAX} characters.`);
  return { title: t, body: b };
}

function checkKind(kind) {
  if (!KINDS.includes(kind)) throw fail(400, 'VALIDATION_ERROR', 'Choose the kind: an event update, or news & offers.');
  return kind;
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

const DAY_MS = 86_400_000;
/** A held notification older than this was left by a crash between saving and the re-check. */
const HELD_STALE_MS = 10 * 60_000;

/**
 * THE ORGANIZER'S DAILY LIMIT is counted by when notifications GO OUT, not
 * when they were written (review, 2026-12-03): three scheduled for next week
 * no longer block tonight's "change of plans". The rule: no 24 hours may hold
 * more than ORGANIZER_DAILY_LIMIT.
 *
 * Counted: everything except cancelled ones and ones that failed before
 * reaching anybody. A send that reached people and then failed counts — they
 * got it.
 */
async function countedAround(organizerId, atMs) {
  const { data, error } = await supabase.from('app_broadcasts')
    .select('id, created_at, scheduled_at, status, recipients')
    .eq('organizer_id', organizerId).neq('status', 'cancelled')
    .gt('scheduled_at', new Date(atMs - DAY_MS).toISOString())
    .lt('scheduled_at', new Date(atMs + DAY_MS).toISOString())
    .order('created_at', { ascending: true }).order('id', { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data || []).filter((b) => !(b.status === 'failed' && !(Number(b.recipients) > 0)));
}

/**
 * Would one more at `atMs` make some 24 hours hold more than `limit`? Only
 * windows containing `atMs` can change, and the fullest of them starts at one
 * of the notifications in it, so those starts are the ones to try.
 */
function overLimit(otherTimes, atMs, limit = ORGANIZER_DAILY_LIMIT) {
  const times = [...otherTimes, atMs];
  for (const start of times) {
    if (start > atMs || start <= atMs - DAY_MS) continue;
    if (times.filter((t) => t >= start && t < start + DAY_MS).length > limit) return true;
  }
  return false;
}

const timeOf = (b) => new Date(b.scheduled_at).getTime();

function limitFail(scheduled) {
  return fail(429, 'RATE_LIMITED', scheduled
    ? `You can send ${ORGANIZER_DAILY_LIMIT} app notifications in any 24 hours, and that time would make one more. Choose another time.`
    : `You can send ${ORGANIZER_DAILY_LIMIT} app notifications in any 24 hours. Schedule this one for later, or try again later.`);
}

/** For the page: sent in the last 24 hours, scheduled for the next 24, and whether one can go now. */
async function limitNow(organizerId, now = new Date()) {
  const nowMs = now.getTime();
  const rows = await countedAround(organizerId, nowMs);
  return {
    perDay: ORGANIZER_DAILY_LIMIT,
    used: rows.filter((b) => timeOf(b) <= nowMs).length,
    upcoming: rows.filter((b) => timeOf(b) > nowMs).length,
    canSendNow: !overLimit(rows.map(timeOf), nowMs),
  };
}

/** Why a send now would reach nobody, in the sender's words. */
function nobodyFail(kind, people, type) {
  if (kind === 'offer' && people > 0) {
    return fail(409, 'CONFLICT', `Nobody would get this. None of the ${people.toLocaleString('en-US')} people in this audience has turned on News & offers in the Eventsli app (Notifications › News & offers › Turn on), or each already got one today. Send it as an event update if it is about one event, or use "Send me a test" to see it on your own phone.`);
  }
  return fail(409, 'CONFLICT', kind === 'offer'
    ? 'Nobody would get this: nobody is in this audience yet. Choose another audience, or use "Send me a test" to see it on your own phone.'
    : `Nobody would get this: nobody ${type === 'event_savers' ? 'has saved' : type === 'event_all' ? 'holds a ticket for, or has saved,' : 'holds a paid ticket for'} this event yet. Use "Send me a test" to see it on your own phone.`);
}

/** Everyone a message would reach now: the audience, then (offers) the opt-in and the daily cap. */
async function recipients(audience, kind, organizerId) {
  const all = await audienceUsers(audience, { organizerId });
  const eligible = kind === 'offer' ? await offerEligible(all) : all;
  return { all, eligible };
}

// ─── The API's verbs ───────────────────────────────────────────────────────

/** "240 people · 180 get it · 150 on their phone": before anything is sent. */
async function preview(scope, input) {
  const kind = checkKind(input.kind || 'update');
  const { audience } = await checkAudience(scope, { audience: input.audience, kind });
  const { all, eligible } = await recipients(audience, kind, scope.organizerId);
  const phones = await withApp(eligible);
  return { people: all.size, eligible: eligible.size, withApp: phones.size };
}

async function create(scope, input, userId) {
  const words = checkWords(input);
  const kind = checkKind(input.kind || 'update');
  const { audience, event: audienceEvent } = await checkAudience(scope, { audience: input.audience, kind });
  const { action, event: tapEvent } = await checkAction(scope, input.action, audienceEvent);
  const at = checkWhen(input.scheduledAt);
  const scheduledAt = at || new Date().toISOString();
  const atMs = new Date(scheduledAt).getTime();
  const organizer = scope.sender === 'organizer';
  if (organizer && overLimit((await countedAround(scope.organizerId, atMs)).map(timeOf), atMs)) throw limitFail(Boolean(at));
  // Sent now to nobody: refused, saying why (owner, 2026-12-05: "I sent a
  // notification and it is not in the app" — it went out as "Sent · 0").
  // A scheduled one may wait for its audience to grow.
  if (!at) {
    const { all, eligible } = await recipients(audience, kind, scope.organizerId);
    if (!eligible.size) throw nobodyFail(kind, all.size, audience.type);
  }
  const { data, error } = await supabase.from('app_broadcasts').insert({
    sender_type: scope.sender,
    organizer_id: scope.sender === 'organizer' ? scope.organizerId : null,
    created_by: userId || null,
    kind,
    ...words,
    audience,
    action,
    event_id: tapEvent?.id || null,
    // An organizer's is HELD until the re-check below: nothing sends a held one.
    status: organizer ? 'held' : 'scheduled',
    scheduled_at: scheduledAt,
  }).select('*').single();
  if (error) throw new Error(error.message);
  let row = data;
  // The count above and the insert are two steps, so two sends at the same
  // moment could both pass it. Checked again now that this row exists: the
  // ones saved earlier stand, a later one that would break the limit is
  // cancelled. It was held all along, so it cannot have gone out in between
  // (review, 2026-12-03 — it used to be 'scheduled' already, and the
  // scheduler could send it before this check cancelled it).
  if (organizer) {
    const rows = await countedAround(scope.organizerId, atMs);
    const earlier = rows.filter((b) => b.id !== row.id
      && (b.created_at < row.created_at || (b.created_at === row.created_at && b.id < row.id)));
    if (overLimit(earlier.map(timeOf), atMs)) {
      await supabase.from('app_broadcasts').update({ status: 'cancelled' }).eq('id', row.id).eq('status', 'held');
      throw limitFail(Boolean(at));
    }
    const { data: released, error: releaseError } = await supabase.from('app_broadcasts')
      .update({ status: 'scheduled' }).eq('id', row.id).eq('status', 'held').select('*').maybeSingle();
    if (releaseError || !released) throw new Error(releaseError?.message || 'held notification was not released');
    row = released;
  }
  // Now: sent in the background — a large audience takes a while, and the
  // page shows "Sending…" until the list is reloaded.
  if (!at) setImmediate(() => { send(row.id).catch(() => undefined); });
  return shape(row, { event: tapEvent });
}

/** The push's `data`: what the phone does on a tap (attendee/src/lib/push.ts). */
function pushExtra(action) {
  const a = action || { type: 'inbox' };
  return {
    action: a.type,
    ...(a.eventSlug ? { eventSlug: a.eventSlug } : {}),
    ...(a.organizerSlug ? { organizerSlug: a.organizerSlug } : {}),
    ...(a.url ? { url: a.url } : {}),
  };
}

/**
 * "Send me a test": the message, exactly as it will arrive, on the sender's
 * own phones only. Not saved as a notification, not counted, not capped.
 */
async function test(scope, input, userId) {
  const words = checkWords(input);
  const kind = checkKind(input.kind || 'update');
  const { event: audienceEvent } = input.audience?.type
    ? await checkAudience(scope, { audience: input.audience, kind }).catch(() => ({ event: null }))
    : { event: null };
  const { action, event: tapEvent } = await checkAction(scope, input.action, audienceEvent);
  const phones = await withApp(new Set([userId]));
  if (!phones.size) {
    throw fail(409, 'CONFLICT', 'Sign in to the Eventsli app on your phone first, with this same account, and allow notifications.');
  }
  // Also written to the sender's own inbox (owner, 2026-12-05: the test
  // arrived on the lock screen but was "not in the application"). It used to
  // be push-only. Not linked to any notification, so it counts nowhere.
  const live = await liveAction(action, tapEvent?.id || null);
  const note = {
    id: null, user_id: userId, kind: kind === 'offer' ? 'offer' : 'broadcast',
    title: `Test · ${words.title}`.slice(0, 120), body: words.body,
    event_id: live.type === 'event' ? tapEvent?.id || null : null, order_id: null,
  };
  const { data: saved, error: saveError } = await supabase.from('user_notifications').insert({
    user_id: userId, kind: note.kind, title: note.title, body: note.body, event_id: note.event_id,
    dedupe_key: `test:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
  }).select('id').maybeSingle();
  // Best effort: the push still goes when the inbox write fails.
  if (saveError) logger.warn({ err: saveError.message }, 'test notification not written to the inbox');
  else note.id = saved?.id || null;
  const result = await notify.pushOnly([note], pushExtra(live));
  if (!result.sent) {
    // Not delivered: the inbox copy goes too, so "failed" means nothing arrived.
    if (note.id) await supabase.from('user_notifications').delete().eq('id', note.id).eq('user_id', userId);
    throw fail(409, 'CONFLICT', testFailure(result));
  }
  return { phones: result.sent };
}

/**
 * Why a test did not go out, in the sender's words (review, 2026-12-03): it
 * used to always blame the phone's settings, even when the cause was ours.
 */
function testFailure({ disabled = false, errors = [], unreachable = false } = {}) {
  if (disabled) return 'Phone notifications are switched off on Eventsli’s server right now. This is on our side, not your phone.';
  if (errors.includes('DeviceNotRegistered')) return 'Your phone’s sign-up for notifications has expired. Open the Eventsli app on it again, then try again.';
  if (errors.includes('InvalidCredentials')) return 'Eventsli’s notification setup for your kind of phone is not finished yet. This is on our side, not your phone.';
  if (errors.includes('MessageRateExceeded') || errors.includes('MessageTooBig')) return 'Too many tests at once. Wait a minute, then try again.';
  if (unreachable) return 'We could not reach the notification service just now. Try again in a minute.';
  if (errors.length) return `Apple or Google refused the test (${errors[0]}). Try again in a minute.`;
  return 'The test could not be delivered to your phone just now. Check notifications are allowed for Eventsli, then try again.';
}

/**
 * Claim a notification for sending. A normal claim takes it from
 * 'scheduled'; a RESUME takes one left 'sending' for RESUME_AFTER_MS (the
 * server restarted mid-send). Either way only one process wins: the update
 * is conditional on the status and the attempt count it read. After
 * MAX_ATTEMPTS it is marked failed instead (review, 2026-12-02).
 */
async function claim(id, { resume = false, now = new Date() } = {}) {
  const { data: cur, error } = await supabase.from('app_broadcasts')
    .select('id, status, attempts, claimed_at').eq('id', id).maybeSingle();
  if (error || !cur) return null;
  const attempts = Number(cur.attempts) || 0;
  if (resume) {
    const stale = cur.status === 'sending' && (!cur.claimed_at || new Date(cur.claimed_at).getTime() < now.getTime() - RESUME_AFTER_MS);
    if (!stale) return null;
    if (attempts >= MAX_ATTEMPTS) {
      await supabase.from('app_broadcasts').update({ status: 'failed', error: 'Sending was interrupted too many times.' })
        .eq('id', id).eq('status', 'sending').eq('attempts', attempts);
      return null;
    }
  } else if (cur.status !== 'scheduled') {
    return null;
  }
  const { data: row } = await supabase.from('app_broadcasts')
    .update({ status: 'sending', claimed_at: now.toISOString(), attempts: attempts + 1 })
    .eq('id', id).eq('status', cur.status).eq('attempts', attempts).select('*').maybeSingle();
  return row || null;
}

/** "2026-12-02": the day an offer counts against (UTC), from when it was due. */
const offerDay = (row) => new Date(row.scheduled_at || row.created_at || Date.now()).toISOString().slice(0, 10);

/**
 * Send one notification (or finish one that was cut off). Never throws.
 *
 *   · An EVENT UPDATE whose event is over by the time it goes out is refused
 *     ("failed"): late, it is no longer an update (review, 2026-12-02).
 *   · What a tap opens is checked NOW: an event that is no longer published
 *     opens the app's notifications instead of a page that is gone.
 *   · An OFFER is written under the person's "offer-day" key, so two offers
 *     the same day can never both reach one person, even sent at the same
 *     moment — the database refuses the second (review, 2026-12-02).
 *   · The counts are read back from the inbox, so a resumed send reports the
 *     whole send, not only its second half.
 */
async function send(id, { resume = false } = {}) {
  const row = await claim(id, { resume });
  if (!row) return null;
  try {
    const kind = row.kind === 'offer' ? 'offer' : 'update';
    if (kind === 'update' && row.audience?.eventId) {
      const ev = await loadEvent(row.audience.eventId);
      if (!ev || eventOver(ev)) {
        await supabase.from('app_broadcasts').update({ status: 'failed', error: 'The event was over before it could go out.' }).eq('id', row.id);
        return null;
      }
    }
    const action = await liveAction(row.action || { type: 'inbox' }, row.event_id);
    const { all, eligible } = await recipients(row.audience, kind, row.organizer_id);
    const items = [...eligible].map((userId) => ({
      userId,
      kind: kind === 'offer' ? 'offer' : 'broadcast',
      eventId: action.type === 'event' ? row.event_id || null : null,
      broadcastId: row.id,
      dedupeKey: kind === 'offer' ? `offer-day:${offerDay(row)}` : `broadcast:${row.id}`,
      title: row.title,
      body: row.body,
    }));
    const { created, pushed, failed } = await notify.deliver(items, { extra: pushExtra(action) });
    const reached = await countReached(row.id, created);
    const counts = {
      audience_size: all.size,
      recipients: reached,
      skipped: Math.max(0, all.size - reached),
      pushed: (Number(row.pushed) || 0) + pushed,
    };
    // `deliver` never throws, so a refused inbox write (or notifications
    // switched off) comes back as a reason — never "Sent · 0 reached" (review).
    // Cut off PART WAY (some people reached): it stays 'sending', so the
    // scheduler resumes it after RESUME_AFTER_MS and reaches the rest; the
    // people already reached are skipped by their inbox key. Marking it
    // failed used to let it be sent again by hand, twice to those people
    // (review, 2026-12-03).
    if (failed && items.length && reached > 0) {
      logger.warn({ broadcast: row.id, reason: failed, recipients: reached }, 'app broadcast cut off part way; it will be resumed');
      await supabase.from('app_broadcasts').update({ ...counts }).eq('id', row.id).eq('status', 'sending');
      return null;
    }
    if (failed && items.length) {
      logger.error({ broadcast: row.id, reason: failed, recipients: reached }, 'app broadcast failed');
      await supabase.from('app_broadcasts').update({ status: 'failed', ...counts, error: String(failed).slice(0, 500) }).eq('id', row.id);
      return null;
    }
    await supabase.from('app_broadcasts').update({ status: 'sent', sent_at: new Date().toISOString(), ...counts }).eq('id', row.id);
    logger.info({ broadcast: row.id, resumed: resume, ...counts }, 'app broadcast sent');
    return { created, pushed };
  } catch (err) {
    logger.error({ err: err.message, broadcast: row.id }, 'app broadcast failed');
    await supabase.from('app_broadcasts').update({ status: 'failed', error: String(err.message).slice(0, 500) }).eq('id', row.id);
    return null;
  }
}

/** What a tap does, checked at send time: an unpublished event opens the inbox. */
async function liveAction(action, eventId) {
  if (action.type !== 'event') return action;
  const ev = await loadEvent(action.eventId || eventId);
  if (!ev || ev.status !== 'published' || !ev.slug) return { type: 'inbox' };
  return { ...action, eventSlug: ev.slug };
}

/** People this notification reached: its inbox rows (all attempts together). */
async function countReached(id, fallback) {
  const { count, error } = await supabase.from('user_notifications')
    .select('id', { count: 'exact', head: true }).eq('broadcast_id', id);
  return error || !Number.isFinite(count) ? fallback : count;
}

/**
 * The scheduler's job: every notification whose time has come, then any send
 * that a restart cut off more than RESUME_AFTER_MS ago.
 */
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
  const { data: stuck, error: stuckError } = await supabase.from('app_broadcasts')
    .select('id').eq('status', 'sending').lt('claimed_at', new Date(now.getTime() - RESUME_AFTER_MS).toISOString())
    .order('claimed_at').limit(5);
  if (stuckError) throw new Error(stuckError.message);
  for (const b of stuck || []) {
    // eslint-disable-next-line no-await-in-loop
    if (await send(b.id, { resume: true })) sent += 1;
  }
  // A held one this old was left by a crash between saving and the limit
  // re-check: it never went out, so it is cancelled and stops counting.
  await supabase.from('app_broadcasts').update({ status: 'cancelled', error: 'Not sent: saving was interrupted.' })
    .eq('status', 'held').lt('created_at', new Date(now.getTime() - HELD_STALE_MS).toISOString());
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

/** How many people tapped each of these notifications. */
async function openedCounts(ids) {
  const out = new Map();
  await Promise.all(ids.map(async (id) => {
    const { count, error } = await supabase.from('user_notifications')
      .select('id', { count: 'exact', head: true }).eq('broadcast_id', id).not('opened_at', 'is', null);
    if (!error) out.set(id, count || 0);
  }));
  return out;
}

async function list(scope) {
  let q = supabase.from('app_broadcasts').select('*').order('created_at', { ascending: false }).limit(100);
  q = scope.sender === 'organizer' ? q.eq('organizer_id', scope.organizerId) : q;
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = data || [];
  const eventIds = [...new Set(rows.flatMap((b) => [b.event_id, b.audience?.eventId]).filter(Boolean))];
  const events = new Map();
  if (eventIds.length) {
    const { data: evs } = await supabase.from('events').select('id, slug, title').in('id', eventIds);
    for (const e of evs || []) events.set(e.id, e);
  }
  const orgs = new Map();
  const orgIds = [...new Set(rows.map((b) => b.organizer_id).filter(Boolean))];
  if (scope.sender === 'admin' && orgIds.length) {
    const { data: os } = await supabase.from('organizers').select('id, display_name').in('id', orgIds);
    for (const o of os || []) orgs.set(o.id, o.display_name);
  }
  const opened = await openedCounts(rows.filter((b) => Number(b.recipients) > 0).slice(0, RESULTS_FOR).map((b) => b.id));
  return {
    // A held one is mid-save (or about to be cancelled): not shown.
    items: rows.filter((b) => b.status !== 'held').map((b) => ({
      ...shape(b, { event: events.get(b.event_id) || null, opened: opened.has(b.id) ? opened.get(b.id) : null }),
      audienceEvent: events.get(b.audience?.eventId)?.title || null,
      organizerName: orgs.get(b.organizer_id) || null,
    })),
    limit: scope.sender === 'organizer' ? await limitNow(scope.organizerId) : null,
  };
}

/** Events to pick from: an organizer's own, or (admin) any by name. With what templates fill in. */
async function events(scope, q = '') {
  let query = supabase.from('events').select('id, slug, title, starts_at, timezone, city, venue_name, status, cover_url')
    .order('starts_at', { ascending: false }).limit(50);
  if (scope.sender === 'organizer') query = query.eq('organizer_id', scope.organizerId);
  else query = query.in('status', ['published', 'completed', 'cancelled']);
  const safe = String(q || '').replace(/[%_,()]/g, ' ').trim().slice(0, 80);
  if (safe) query = query.ilike('title', `%${safe}%`);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data || []).map((e) => ({
    id: e.id, slug: e.slug, title: e.title, startsAt: e.starts_at, timezone: e.timezone, city: e.city, venue: e.venue_name, status: e.status,
    // The picker shows each event's picture (owner, 2026-12-05).
    coverUrl: e.cover_url || null,
  }));
}

function shape(b, { event = null, opened = null } = {}) {
  return {
    id: b.id,
    sender: b.sender_type,
    kind: b.kind || 'update',
    title: b.title,
    body: b.body,
    audience: b.audience,
    action: b.action || { type: 'inbox' },
    event: event ? { id: event.id, slug: event.slug, title: event.title } : null,
    status: b.status,
    scheduledAt: b.scheduled_at,
    sentAt: b.sent_at,
    audienceSize: b.audience_size,
    recipients: b.recipients,
    skipped: b.skipped,
    // Phones: what Expo accepted, less what Apple/Google refused afterwards
    // (push receipts, attendeeNotifications.checkReceipts).
    pushed: b.pushed == null ? b.pushed : Math.max(0, Number(b.pushed) - (Number(b.push_failed) || 0)),
    opened,
    error: b.status !== 'failed' ? null
      : Number(b.recipients) > 0
        ? `It stopped part way: ${Number(b.recipients).toLocaleString('en-US')} people got it, the rest did not. Don’t send it again to everyone; contact support.`
        : 'It could not be sent. Try again, or contact support.',
    createdAt: b.created_at,
  };
}

module.exports = {
  preview, create, test, send, sendDue, cancel, list, events,
  // For tests.
  checkWords, checkWhen, checkKind, checkAction, pushExtra, overLimit, testFailure, AUDIENCES, ACTIONS, ORGANIZER_DAILY_LIMIT, TITLE_MAX, BODY_MAX,
};
