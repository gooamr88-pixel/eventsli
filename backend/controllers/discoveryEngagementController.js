const { supabase } = require('../config/supabase');
const metrics = require('../services/discoveryMetrics');
const discoverySettings = require('../services/discoverySettings');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const logger = require('../utils/logger');

/**
 * Discovery engagement (2026-12-05) — services/discoveryMetrics.js says what
 * is measured and why.
 *
 *   POST /public/discovery/events   impressions, clicks, purchases from a list
 *   GET  /me/interests              the kinds of events this person books and saves
 *   GET  /admin/discovery/report    Admin › Discovery
 */

// ─── POST /public/discovery/events ──────────────────────────────────────────
/** Best effort by design: a refused or failed batch answers 202 and costs the client nothing. */
async function recordBatch(req, res) {
  try {
    const tuned = await discoverySettings.ranking();
    const ctx = { ...metrics.contextFrom(req.body?.context), weights: tuned.weights, tuning: tuned.tuning };
    const { stored } = await metrics.record(req.body, { ctx, version: tuned.version });
    return sendOk(res, { stored }, { status: 202 });
  } catch (err) {
    logger.warn({ err: err.message }, 'discovery: could not store a batch');
    return sendOk(res, { stored: 0 }, { status: 202 });
  }
}

// ─── GET /me/interests ──────────────────────────────────────────────────────
/**
 * Up to five categories, most wanted first: each paid booking counts twice,
 * each saved event once. The website's "Recommended for you" sends them as
 * `prefer` on the public list (so the public list itself never reads who is
 * asking). Nothing is derived from what was merely looked at.
 */
async function interests(req, res, next) {
  try {
    const userId = req.user.id;
    const [orders, saved] = await Promise.all([
      supabase.from('orders').select('events ( category )').eq('user_id', userId).eq('status', 'paid')
        .order('created_at', { ascending: false }).limit(100),
      supabase.from('saved_events').select('events ( category )').eq('user_id', userId).limit(200),
    ]);
    const score = new Map();
    const add = (rows, n) => {
      for (const r of rows || []) {
        const ev = Array.isArray(r.events) ? r.events[0] : r.events;
        if (ev?.category) score.set(ev.category, (score.get(ev.category) || 0) + n);
      }
    };
    if (!orders.error) add(orders.data, 2);
    else logger.warn({ err: orders.error.message }, 'interests: could not read bookings');
    if (!saved.error) add(saved.data, 1);
    const categories = [...score.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0])).slice(0, 5).map(([c]) => c);
    return sendOk(res, { categories });
  } catch (err) { return next(err); }
}

// ─── GET /admin/discovery/report ────────────────────────────────────────────
async function report(req, res, next) {
  try {
    const days = Math.min(Math.max(Number.parseInt(req.query.days, 10) || 30, 1), 180);
    const [data, tuned] = await Promise.all([metrics.report(days), discoverySettings.ranking()]);
    return sendOk(res, { ...data, current: tuned });
  } catch (err) {
    if (/discovery_report|does not exist|schema cache/i.test(err.message)) {
      return sendFail(res, { status: 503, error: 'SERVICE_UNAVAILABLE', message: 'Discovery reporting is not set up on this database yet (migration 20270107090000).' });
    }
    return next(err);
  }
}

module.exports = { recordBatch, interests, report };
