const fees = require('../services/feeReportService');
const { sendOk, sendFail, ERROR_STATUS } = require('../utils/responseEnvelope');

/**
 * Fees & payouts (2026-11-29): what card processing, Eventsli and the
 * organizer each received — per event, and across all of an organizer's events.
 */
function failed(res, next, err) {
  if (err.code && ERROR_STATUS[err.code]) {
    return sendFail(res, { status: ERROR_STATUS[err.code], error: err.code, message: err.message });
  }
  return next(err);
}

// GET /events/:eventId/fees   (behind verifyEventOwner)
async function forEvent(req, res, next) {
  try { return sendOk(res, await fees.forEvent(req.params.eventId)); } catch (err) { return failed(res, next, err); }
}

// GET /organizer/fees
async function forOrganizer(req, res, next) {
  try {
    const organizerId = req.user?.access?.organizerId;
    if (!organizerId) return sendFail(res, { status: 404, error: 'NOT_FOUND', message: 'You do not have an organizer profile yet.' });
    return sendOk(res, await fees.forOrganizer(organizerId));
  } catch (err) { return failed(res, next, err); }
}

module.exports = { forEvent, forOrganizer };
