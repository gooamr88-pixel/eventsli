/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CONTENT RULE'S PEOPLE SIDE (owner decision, 2026-12-04).
 *
 * Two lists admins keep, both read by the automatic checks in contentReview.js:
 *
 *   · REPORTS — anyone can say "this event breaks the guidelines" from its
 *     page. One open report per person per event (a second tap is the same
 *     report).
 *
 *   · RESTRICTED VENUES — bars, pubs, clubs, casinos. An event at one is held
 *     for an admin at publish (contentReview.restrictedVenue).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE MODERATION QUEUE IS ONE CASE PER EVENT, not one row per report. Five
 * people reporting the same open-bar party is one decision, and the admin sees
 * it as "5 reports: alcohol ×4, other ×1". A case's status is:
 *
 *   open       at least one report is waiting for a decision
 *   upheld     the latest decision was to act on it (the event was taken down
 *              or suspended through the event's own Reject/Suspend)
 *   dismissed  the latest decision was no action
 *
 * A NEW report on a dismissed event opens the case again: the earlier decision
 * stays in its history.
 *
 * NOTHING HERE CHANGES AN EVENT. A report never hides, suspends or deletes
 * anything by itself, and neither does deciding one: taking an event down is
 * the existing admin Reject/Suspend (which email the organizer and close open
 * checkouts), called by the admin console before the case is closed.
 *
 * EVERY STEP IS IN admin_audit: content.report_filed (no reporter identity —
 * reporters stay private even from the trail), content.case_upheld or
 * content.case_dismissed with the admin, note and report ids, and the event's
 * own event.rejected / event.suspended. `history()` reads them back per event.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const crypto = require('node:crypto');
const { supabase } = require('../config/supabase');
const { venueKey } = require('./contentRule');

const REASONS = Object.freeze(['alcohol', 'gambling', 'adult', 'drugs', 'other']);
/** Reports one person may file in 24 hours, across every event. */
const DAILY_REPORT_LIMIT = 5;
/** This many reports on one event inside an hour is shown to admins as a burst. */
const BURST_COUNT = 5;
const BURST_WINDOW_MS = 60 * 60 * 1000;
const CASE_STATUSES = Object.freeze(['open', 'upheld', 'dismissed']);
/** How an upheld case was acted on, recorded with the decision. */
const ACTIONS = Object.freeze(['rejected', 'suspended', 'already_down']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * Who reported, as a one-way hash: the account when signed in, otherwise the
 * address. Enough to stop one person filing the same report twenty times; not
 * enough to say who they are.
 */
function reporterKey({ userId, ip }) {
  const who = userId ? `u:${userId}` : `ip:${ip || 'unknown'}`;
  // Keyed with the server's IP_HASH_SALT (as utils/crypto.hashIp is), so a
  // copy of the table cannot be matched back to addresses by hashing guesses.
  const salt = process.env.IP_HASH_SALT || 'eventsli-content-report';
  return crypto.createHmac('sha256', salt).update(`content-report|${who}`).digest('hex');
}

// ─── Filing ────────────────────────────────────────────────────────────────

/**
 * File a report against a live event. Returns `{ created, reportId, eventId }`:
 * created is false when this person already has an open report on it (answered
 * as success all the same — "already reported" is no use to anyone).
 */
async function fileReport({ slug, reason, details, userId, ip }) {
  if (!REASONS.includes(reason)) throw fail('VALIDATION_ERROR', 'Choose what the problem is.');
  const { data: event, error } = await supabase
    .from('events').select('id, status').eq('slug', slug).maybeSingle();
  if (error) throw new Error(error.message);
  if (!event || event.status !== 'published') throw fail('EVENT_NOT_FOUND', 'That event is not on Eventsli.');

  const key = reporterKey({ userId, ip });

  // ABUSE: one person (account, or address when signed out) files at most
  // DAILY_REPORT_LIMIT reports a day across ALL events. The route's limiter
  // (10 an hour per address) slows a burst; this stops a patient campaign
  // against one organizer's events. Counted in the database, so it holds
  // across API workers and restarts.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await supabase.from('content_reports')
    .select('id', { count: 'exact', head: true })
    .eq('reporter_key', key).gte('created_at', since);
  if (countError) throw new Error(countError.message);
  if ((count || 0) >= DAILY_REPORT_LIMIT) {
    throw fail('RATE_LIMITED', 'You have sent a lot of reports today. Our team is looking at them; try again tomorrow.');
  }

  const text = typeof details === 'string' && details.trim() ? details.trim().slice(0, 1000) : null;
  const { data, error: insertError } = await supabase.from('content_reports').insert({
    event_id: event.id,
    reporter_id: userId || null,
    reporter_key: key,
    reason,
    details: text,
  }).select('id').single();
  if (insertError) {
    if (insertError.code === '23505') return { created: false, reportId: null, eventId: event.id };
    throw new Error(insertError.message);
  }
  return { created: true, reportId: data.id, eventId: event.id };
}

// ─── The queue ─────────────────────────────────────────────────────────────

// reporter_key and the reporter's organizer link are read to COUNT, never
// returned: admins see "3 people, 2 from organizer accounts", not who.
const REPORT_COLUMNS = `id, event_id, reporter_id, reporter_key, reason, details, status, resolution, resolution_action, resolved_at, created_at,
  reporter:profiles!content_reports_reporter_id_fkey ( organizers!organizers_owner_user_id_fkey ( id ) ),
  resolver:profiles!content_reports_resolved_by_fkey ( id, full_name, email ),
  events ( id, slug, title, status, starts_at, timezone, city, venue_name, suspended_reason, rejection_reason,
           organizers ( id, display_name ) )`;

const one = (x) => (Array.isArray(x) ? x[0] : x) || null;

/** Is the reporter's account an organizer's? (A rival organizer is the abuse to watch for.) */
function fromOrganizer(r) {
  const reporter = one(r.reporter);
  const orgs = reporter?.organizers;
  return Array.isArray(orgs) ? orgs.length > 0 : Boolean(orgs);
}

/**
 * Signals that help an admin tell a real problem from a campaign, computed
 * from the reports on one event without naming anyone:
 *   people        distinct reporters (account, or address when signed out)
 *   signedIn      how many of those were signed in
 *   organizers    how many were organizer accounts — a rival organizer
 *                 reporting is the abuse this exists to show
 *   burst         BURST_COUNT or more reports inside one hour
 *   ownOrganizer  a report from the event's OWN organizer account (rare; odd)
 */
function signals(rows, eventOrganizerId) {
  const people = new Map();
  for (const r of rows) {
    if (!people.has(r.reporter_key)) people.set(r.reporter_key, { signedIn: Boolean(r.reporter_id), organizer: fromOrganizer(r), own: false });
    const reporter = one(r.reporter);
    const orgIds = (Array.isArray(reporter?.organizers) ? reporter.organizers : [reporter?.organizers]).filter(Boolean).map((o) => o.id);
    if (eventOrganizerId && orgIds.includes(eventOrganizerId)) people.get(r.reporter_key).own = true;
  }
  const times = rows.map((r) => new Date(r.created_at).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
  let burst = false;
  for (let i = 0, j = 0; j < times.length; j += 1) {
    while (times[j] - times[i] > BURST_WINDOW_MS) i += 1;
    if (j - i + 1 >= BURST_COUNT) { burst = true; break; }
  }
  const list = [...people.values()];
  return {
    people: list.length,
    signedIn: list.filter((p) => p.signedIn).length,
    organizers: list.filter((p) => p.organizer && !p.own).length,
    ownOrganizer: list.some((p) => p.own),
    burst,
  };
}

function shapeReport(r) {
  const resolver = one(r.resolver);
  return {
    id: r.id,
    reason: r.reason,
    details: r.details,
    status: r.status,
    // Whether the reporter was signed in, and whether as an organizer — never who.
    fromAccount: Boolean(r.reporter_id),
    fromOrganizer: fromOrganizer(r),
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    resolution: r.resolution,
    action: r.resolution_action || null,
    resolvedBy: resolver ? { id: resolver.id, name: resolver.full_name || resolver.email } : null,
  };
}

function shapeEvent(e) {
  if (!e) return null;
  const org = one(e.organizers);
  return {
    id: e.id, slug: e.slug, title: e.title, status: e.status, startsAt: e.starts_at,
    timezone: e.timezone, city: e.city, venue: e.venue_name,
    organizer: org ? { id: org.id, name: org.display_name } : null,
  };
}

/**
 * Group reports into one case per event. Pure, so the status rules are tested
 * without a database (test/contentModeration.test.js).
 */
function toCases(rows) {
  const byEvent = new Map();
  for (const r of rows) {
    if (!byEvent.has(r.event_id)) byEvent.set(r.event_id, { event: shapeEvent(one(r.events)), reports: [], rows: [] });
    byEvent.get(r.event_id).reports.push(shapeReport(r));
    byEvent.get(r.event_id).rows.push(r);
  }
  const cases = [];
  for (const [eventId, { event, reports, rows: raw }] of byEvent) {
    reports.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const open = reports.filter((r) => r.status === 'open');
    const decided = reports.filter((r) => r.status !== 'open')
      .sort((a, b) => String(b.resolvedAt).localeCompare(String(a.resolvedAt)));
    const latest = decided[0] || null;
    const reasons = {};
    for (const r of (open.length ? open : reports)) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
    cases.push({
      eventId,
      event,
      status: open.length > 0 ? 'open' : latest.status,
      openCount: open.length,
      totalCount: reports.length,
      reasons,
      // Over the OPEN reports when there are any: what is being decided now.
      signals: signals(open.length ? raw.filter((r) => r.status === 'open') : raw, event?.organizer?.id || null),
      firstReportedAt: reports[reports.length - 1].createdAt,
      lastReportedAt: reports[0].createdAt,
      lastDecision: latest ? {
        status: latest.status, action: latest.action, at: latest.resolvedAt, by: latest.resolvedBy, note: latest.resolution,
      } : null,
      reports,
    });
  }
  // Waiting longest first for open cases; most recently decided first otherwise.
  return cases.sort((a, b) => (a.status === 'open' && b.status === 'open'
    ? String(a.firstReportedAt).localeCompare(String(b.firstReportedAt))
    : String(b.lastDecision?.at || b.lastReportedAt).localeCompare(String(a.lastDecision?.at || a.lastReportedAt))));
}

/**
 * The moderation queue: cases in one status ('open', 'upheld', 'dismissed') or
 * 'all', with counts per status for the tabs.
 */
async function queue({ status = 'open' } = {}) {
  const { data, error } = await supabase
    .from('content_reports').select(REPORT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  const cases = toCases(data || []);
  const counts = { open: 0, upheld: 0, dismissed: 0, all: cases.length };
  for (const c of cases) counts[c.status] += 1;
  return { cases: status === 'all' ? cases : cases.filter((c) => c.status === status), counts };
}

/**
 * Decide every open report on an event at once.
 *
 *   upheld     the admin acted on it. `action` says how: 'rejected' or
 *              'suspended' (done through the event's own endpoint first), or
 *              'already_down' when the event was no longer live.
 *   dismissed  no action; the event stays as it is.
 *
 * Writes nothing to the event. Returns what was closed, for the audit row.
 */
async function decide({ eventId, decision, action = null, note, adminId }) {
  if (!['upheld', 'dismissed'].includes(decision)) throw fail('VALIDATION_ERROR', 'Choose uphold or dismiss.');
  if (decision === 'upheld' && !ACTIONS.includes(action)) throw fail('VALIDATION_ERROR', 'Say how the event was dealt with.');
  const clean = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;

  const { data, error } = await supabase.from('content_reports')
    .update({
      status: decision,
      resolution: clean,
      resolution_action: decision === 'upheld' ? action : null,
      resolved_by: adminId,
      resolved_at: new Date().toISOString(),
    })
    .eq('event_id', eventId)
    .eq('status', 'open')
    .select('id');
  if (error) throw new Error(error.message);
  const ids = (data || []).map((r) => r.id);
  if (ids.length === 0) throw fail('CONFLICT', 'There are no open reports on this event — someone may have just decided it.');
  return { eventId, decision, action: decision === 'upheld' ? action : null, note: clean, reportIds: ids };
}

// ─── The trail ─────────────────────────────────────────────────────────────

/** The audit actions that belong in an event's moderation history. */
const HISTORY_ACTIONS = Object.freeze([
  'content.report_filed', 'content.case_upheld', 'content.case_dismissed',
  'event.approved', 'event.rejected', 'event.suspended', 'event.unsuspended', 'event.cancelled', 'event.edited',
]);

/** Everything that happened to an event that a moderator should see, newest first. */
async function history({ eventId }) {
  const { data, error } = await supabase
    .from('admin_audit')
    .select('id, action, payload, created_at, actor:profiles!admin_audit_actor_id_fkey ( id, full_name, email )')
    .eq('target_type', 'event')
    .eq('target_id', eventId)
    .in('action', HISTORY_ACTIONS)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => {
    const actor = one(row.actor);
    const p = row.payload || {};
    return {
      id: row.id,
      action: row.action,
      at: row.created_at,
      by: actor ? { id: actor.id, name: actor.full_name || actor.email } : null,
      // Only what a moderator needs; reporter identity is never in the trail.
      note: p.note || p.reason || null,
      detail: p.reportAction || p.reportReason || null,
      reports: Array.isArray(p.reportIds) ? p.reportIds.length : null,
    };
  });
}

// ─── Restricted venues ─────────────────────────────────────────────────────

function shapeVenue(v) {
  return {
    id: v.id, name: v.name, city: v.city, googlePlaceId: v.google_place_id,
    reason: v.reason, note: v.note, createdAt: v.created_at,
  };
}

async function listVenues() {
  const { data, error } = await supabase.from('restricted_venues')
    .select('id, name, city, google_place_id, reason, note, created_at')
    .order('name');
  if (error) throw new Error(error.message);
  return (data || []).map(shapeVenue);
}

async function addVenue({ name, city, googlePlaceId, reason = 'alcohol', note, adminId }) {
  const clean = String(name || '').trim();
  const key = venueKey(clean);
  if (!clean || !key) throw fail('VALIDATION_ERROR', 'Give the venue’s name.');
  if (!REASONS.includes(reason)) throw fail('VALIDATION_ERROR', 'Choose why this venue is restricted.');
  const placeId = typeof googlePlaceId === 'string' && googlePlaceId.trim() ? googlePlaceId.trim() : null;
  if (placeId && !/^[A-Za-z0-9_-]{1,300}$/.test(placeId)) throw fail('VALIDATION_ERROR', 'That Google place id does not look right.');

  const { data, error } = await supabase.from('restricted_venues').insert({
    name: clean.slice(0, 200),
    name_key: key.slice(0, 200),
    city: typeof city === 'string' && city.trim() ? city.trim().slice(0, 120) : null,
    google_place_id: placeId,
    reason,
    note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null,
    created_by: adminId || null,
  }).select('id, name, city, google_place_id, reason, note, created_at').single();
  if (error) {
    if (error.code === '23505') throw fail('CONFLICT', 'That venue is already on the list.');
    throw new Error(error.message);
  }
  return shapeVenue(data);
}

async function removeVenue({ id }) {
  const { data, error } = await supabase.from('restricted_venues').delete().eq('id', id).select('id, name');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw fail('NOT_FOUND', 'That venue is not on the list.');
  return data[0];
}

module.exports = {
  REASONS, CASE_STATUSES, ACTIONS, HISTORY_ACTIONS, DAILY_REPORT_LIMIT, BURST_COUNT, signals,
  reporterKey, fileReport, toCases, queue, decide, history, listVenues, addVenue, removeVenue,
};
