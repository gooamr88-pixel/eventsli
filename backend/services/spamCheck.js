const { supabase } = require('../config/supabase');
const spam = require('../utils/spamSignals');
const logger = require('../utils/logger');

/**
 * The spam check on a submitted event (utils/spamSignals.js decides; this
 * gathers what it needs and stores the result on `events.spam_screen`).
 * Run at every submit — dashboard and app — beside the content rule's screen.
 */

const DAY = 86_400_000;

async function context(event, trustLevel) {
  const now = Date.now();
  const [{ data: mine }, { data: org }] = await Promise.all([
    supabase.from('events').select('id, title, starts_at, status, created_at')
      .eq('organizer_id', event.organizer_id).neq('id', event.id)
      .in('status', ['published', 'pending_review', 'draft']).limit(500),
    supabase.from('organizers').select('created_at').eq('id', event.organizer_id).maybeSingle(),
  ]);
  const key = spam.titleKey(event.title);
  const start = Date.parse(event.starts_at);
  const sameTitleByHost = (mine || []).filter((e) => e.status !== 'draft'
    && spam.titleKey(e.title) === key
    && Math.abs(Date.parse(e.starts_at) - start) < 2 * DAY).length;
  const postsLastHour = (mine || []).filter((e) => now - Date.parse(e.created_at) < 3_600_000).length + 1;

  // The same description on other hosts' events from the last 60 days.
  let sameTextElsewhere = 0;
  const fingerprint = spam.textKey(event.description);
  if (fingerprint) {
    const probe = String(event.description).trim().slice(0, 120).replace(/[%_\\,()]/g, ' ');
    const { data: alike } = await supabase.from('events').select('organizer_id, description')
      .neq('organizer_id', event.organizer_id)
      .gte('created_at', new Date(now - 60 * DAY).toISOString())
      .ilike('description', `${probe}%`).limit(20);
    sameTextElsewhere = new Set((alike || [])
      .filter((e) => spam.textKey(e.description) === fingerprint)
      .map((e) => e.organizer_id)).size;
  }

  return {
    sameTitleByHost,
    sameTextElsewhere,
    postsLastHour,
    accountAgeDays: org?.created_at ? (now - Date.parse(org.created_at)) / DAY : 99,
    trustLevel,
  };
}

/** Screen an event, store it, return it. Fail-soft: an error gives a clean screen and a log line. */
async function screenEvent(eventId, { trustLevel = null } = {}) {
  try {
    const { data: event, error } = await supabase.from('events')
      .select('id, organizer_id, title, description, starts_at').eq('id', eventId).single();
    if (error) throw new Error(error.message);
    const result = spam.screen(event, await context(event, trustLevel));
    const { error: upd } = await supabase.from('events').update({ spam_screen: result }).eq('id', eventId);
    if (upd) logger.warn({ err: upd.message, eventId }, 'spam: could not store the screen');
    return result;
  } catch (err) {
    logger.warn({ err: err.message, eventId }, 'spam: check failed; treated as clean');
    return { score: 0, level: 'clean', signals: [], failed: true };
  }
}

/** What admins read: one line per signal. */
function describe(result) {
  return (result?.signals || []).map((s) => s.reason);
}

module.exports = { screenEvent, describe };
