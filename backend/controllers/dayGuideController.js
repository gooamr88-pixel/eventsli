const { supabase } = require('../config/supabase');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const service = require('../services/dayGuideService');

/**
 * The Event Day guide's routes (2026-12-04).
 *
 *   GET /events/:eventId/day-guide      the organizer's form, filled
 *   PUT /events/:eventId/day-guide      the organizer saves it
 *   GET /tickets/events/:eventId/day    a ticket holder's Event Day page
 */

function fail(res, err) {
  return sendFail(res, {
    status: err.status || 400,
    error: err.code || 'VALIDATION_ERROR',
    message: err.message,
    ...(err.field || err.hits ? { meta: { field: err.field || null, hits: err.hits || [] } } : {}),
  });
}

async function eventTimes(eventId) {
  const { data, error } = await supabase
    .from('events').select('id, starts_at, ends_at, timezone').eq('id', eventId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function get(req, res, next) {
  try {
    const event = await eventTimes(req.params.eventId);
    // The organizer (or an admin) sees the guide as stored — a hidden one too,
    // with the reason, and which times no longer fit the event.
    const guide = await service.forEvent(req.params.eventId, {
      event: event ? { startsAt: event.starts_at, endsAt: event.ends_at } : null, audience: 'owner',
    });
    return sendOk(res, { guide, event: event ? { startsAt: event.starts_at, endsAt: event.ends_at, timezone: event.timezone } : null });
  } catch (err) { return next(err); }
}

async function save(req, res, next) {
  try {
    const event = await eventTimes(req.params.eventId);
    if (!event) return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    const guide = await service.save(req.params.eventId, req.body || {}, { userId: req.user?.id, event });
    return sendOk(res, { guide });
  } catch (err) {
    if (err.code === 'VALIDATION_ERROR' || err.code === 'CONTENT_RULE') return fail(res, err);
    return next(err);
  }
}

async function day(req, res, next) {
  try {
    res.set('Cache-Control', 'private, no-store');
    return sendOk(res, await service.dayFor(req.user, req.params.eventId));
  } catch (err) {
    if (err.code === 'NOT_FOUND') return sendFail(res, { status: 404, error: 'NOT_FOUND', message: err.message });
    return next(err);
  }
}

module.exports = { get, save, day };
