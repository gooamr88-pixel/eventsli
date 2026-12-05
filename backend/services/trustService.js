const { supabase } = require('../config/supabase');
const { computeTrust } = require('../utils/trustScore');
const logger = require('../utils/logger');

/**
 * Host trust, read from the database and stored on the organizer
 * (utils/trustScore.js says how it is worked out). Recomputed when the host
 * submits an event and once a day for every host with recent activity.
 */

const DAY = 86_400_000;

async function count(q) {
  const { count: n, error } = await q;
  if (error) throw new Error(error.message);
  return n || 0;
}

/** The facts the score is built from. */
async function gatherFactors(organizerId, now = new Date()) {
  const { data: org, error } = await supabase.from('organizers')
    .select('id, is_banned, created_at, stripe_payouts_enabled')
    .eq('id', organizerId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!org) return null;

  const { data: evs, error: evError } = await supabase.from('events')
    .select('id, status, updated_at').eq('organizer_id', organizerId).limit(1000);
  if (evError) throw new Error(evError.message);
  const rows = evs || [];
  const ids = rows.map((e) => e.id);
  const recentSince = now.getTime() - 180 * DAY;

  const [reportsUpheld, paidOrders] = ids.length ? await Promise.all([
    count(supabase.from('content_reports').select('id', { count: 'exact', head: true })
      .in('event_id', ids.slice(0, 500)).eq('status', 'upheld')),
    count(supabase.from('orders').select('id', { count: 'exact', head: true })
      .in('event_id', ids.slice(0, 500)).eq('status', 'paid')),
  ]) : [0, 0];

  const rejected = rows.filter((e) => e.status === 'rejected');
  return {
    banned: org.is_banned === true,
    accountAgeDays: (now.getTime() - Date.parse(org.created_at)) / DAY,
    published: rows.filter((e) => ['published', 'completed'].includes(e.status)).length,
    rejectedRecent: rejected.filter((e) => Date.parse(e.updated_at) >= recentSince).length,
    rejectedOlder: rejected.filter((e) => Date.parse(e.updated_at) < recentSince).length,
    suspended: rows.filter((e) => e.status === 'suspended').length,
    reportsUpheld,
    paidOrders,
    payoutsEnabled: org.stripe_payouts_enabled === true,
  };
}

/** Work it out now and store it. Returns { score, level, reasons }. */
async function refresh(organizerId) {
  const factors = await gatherFactors(organizerId);
  if (!factors) return null;
  const trust = computeTrust(factors);
  const { error } = await supabase.from('organizers').update({
    trust_score: trust.score,
    trust_level: trust.level,
    trust_factors: { ...factors, reasons: trust.reasons },
    trust_computed_at: new Date().toISOString(),
  }).eq('id', organizerId);
  if (error) logger.warn({ err: error.message, organizerId }, 'trust: could not store the score');
  return trust;
}

/** Best effort: a failed refresh never fails what triggered it. */
async function refreshQuietly(organizerId) {
  try {
    return await refresh(organizerId);
  } catch (err) {
    logger.warn({ err: err.message, organizerId }, 'trust: refresh failed');
    return null;
  }
}

/** The daily job: hosts with an event changed in the last 30 days, or never scored. */
async function refreshActive() {
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  const { data, error } = await supabase.from('events').select('organizer_id').gte('updated_at', since).limit(5000);
  if (error) throw new Error(error.message);
  const { data: unscored, error: uErr } = await supabase.from('organizers').select('id').is('trust_computed_at', null).limit(1000);
  if (uErr) throw new Error(uErr.message);
  const ids = [...new Set([...(data || []).map((r) => r.organizer_id), ...(unscored || []).map((r) => r.id)])];
  let done = 0;
  for (const id of ids) {
    if (await refreshQuietly(id)) done += 1;
  }
  logger.info({ hosts: ids.length, done }, 'trust: daily refresh');
  return { hosts: ids.length, done };
}

module.exports = { gatherFactors, refresh, refreshQuietly, refreshActive };
