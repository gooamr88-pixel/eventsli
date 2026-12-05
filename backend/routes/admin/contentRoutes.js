const express = require('express');
const { body, param, query } = require('express-validator');
const validate = require('../../middleware/validate');
const { sendOk, sendFail } = require('../../utils/responseEnvelope');
const { writeAudit } = require('../../services/auditService');
const moderation = require('../../services/contentModeration');

/**
 * Admin › Content rule (2026-12-04): the moderation queue of reported events,
 * each event's trail, and the list of restricted venues.
 *
 * Guarded by routes/admin/index.js (requireAuth + admin). Mount it only there.
 *
 * Deciding a case changes NO event. Taking one down is the event's own
 * POST /admin/events/:id/reject or /suspend, which the console calls first;
 * this route then closes the reports with the decision and how it was acted on.
 */
const router = express.Router();

const STATUS_FOR = { VALIDATION_ERROR: 400, NOT_FOUND: 404, CONFLICT: 409 };
function failFrom(res, err, next) {
  const status = STATUS_FOR[err.code];
  if (status) return sendFail(res, { status, error: err.code, message: err.message });
  return next(err);
}

// The queue: one case per reported event, with counts per status for the tabs.
router.get(
  '/content/queue',
  query('status').optional().isIn([...moderation.CASE_STATUSES, 'all']),
  validate,
  async (req, res, next) => {
    try {
      const { cases, counts } = await moderation.queue({ status: req.query.status || 'open' });
      return sendOk(res, cases, { meta: { counts } });
    } catch (err) { return next(err); }
  },
);

// Decide every open report on one event.
router.post(
  '/content/events/:eventId/decide',
  param('eventId').isUUID(),
  body('decision').isIn(['upheld', 'dismissed']).withMessage('Choose uphold or dismiss.'),
  body('action').optional({ values: 'null' }).isIn(moderation.ACTIONS),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  validate,
  async (req, res, next) => {
    try {
      const out = await moderation.decide({
        eventId: req.params.eventId,
        decision: req.body.decision,
        action: req.body.action || null,
        note: req.body.note,
        adminId: req.user.id,
      });
      await writeAudit(req, {
        action: `content.case_${out.decision}`, targetType: 'event', targetId: out.eventId,
        payload: { reportIds: out.reportIds, reportAction: out.action, note: out.note },
      });
      return sendOk(res, out);
    } catch (err) { return failFrom(res, err, next); }
  },
);

// One event's moderation trail, newest first.
router.get(
  '/content/events/:eventId/history',
  param('eventId').isUUID(),
  validate,
  async (req, res, next) => {
    try { return sendOk(res, await moderation.history({ eventId: req.params.eventId })); } catch (err) { return next(err); }
  },
);

router.get('/content/venues', async (req, res, next) => {
  try { return sendOk(res, await moderation.listVenues()); } catch (err) { return next(err); }
});

router.post(
  '/content/venues',
  body('name').isString().trim().isLength({ min: 1, max: 200 }).withMessage('Give the venue’s name.'),
  body('city').optional({ values: 'null' }).isString().isLength({ max: 120 }),
  body('googlePlaceId').optional({ values: 'null' }).isString().isLength({ max: 300 }),
  body('reason').optional().isIn(moderation.REASONS),
  body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  validate,
  async (req, res, next) => {
    try {
      const venue = await moderation.addVenue({ ...req.body, adminId: req.user.id });
      await writeAudit(req, {
        action: 'content.venue_restricted', targetType: 'restricted_venue', targetId: venue.id,
        payload: { name: venue.name, city: venue.city, reason: venue.reason },
      });
      return sendOk(res, venue, { status: 201 });
    } catch (err) { return failFrom(res, err, next); }
  },
);

router.delete(
  '/content/venues/:id',
  param('id').isUUID(),
  validate,
  async (req, res, next) => {
    try {
      const removed = await moderation.removeVenue({ id: req.params.id });
      await writeAudit(req, {
        action: 'content.venue_unrestricted', targetType: 'restricted_venue', targetId: req.params.id,
        payload: { name: removed.name },
      });
      return sendOk(res, { removed: true });
    } catch (err) { return failFrom(res, err, next); }
  },
);

// ─── The Event Day guide (2026-12-04 review) ────────────────────────────────
// An organizer's tips and "know before you go" go live without review (they
// change no price or term), so an admin can take them down AT ONCE: the whole
// guide (hide / show), or one tip. Every action is in the audit trail.
const dayGuides = require('../../services/dayGuideService');

router.get('/events/:eventId/day-guide', param('eventId').isUUID(), validate, async (req, res, next) => {
  try {
    const event = await dayGuides.eventTimes(req.params.eventId);
    if (!event) return sendFail(res, { status: 404, error: 'NOT_FOUND', message: 'That event does not exist.' });
    return sendOk(res, { guide: await dayGuides.forEvent(req.params.eventId, { event, audience: 'admin' }) });
  } catch (err) { return next(err); }
});

router.post(
  '/events/:eventId/day-guide/hide',
  param('eventId').isUUID(),
  body('reason').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Say why, in a few words. The organizer sees it.'),
  validate,
  async (req, res, next) => {
    try {
      const guide = await dayGuides.hide(req.params.eventId, { adminId: req.user.id, reason: req.body.reason });
      await writeAudit(req, { action: 'day_guide.hidden', targetType: 'event', targetId: req.params.eventId, payload: { reason: req.body.reason } });
      return sendOk(res, { guide });
    } catch (err) { return failFrom(res, err, next); }
  },
);

router.post('/events/:eventId/day-guide/show', param('eventId').isUUID(), validate, async (req, res, next) => {
  try {
    const guide = await dayGuides.show(req.params.eventId);
    await writeAudit(req, { action: 'day_guide.shown', targetType: 'event', targetId: req.params.eventId, payload: {} });
    return sendOk(res, { guide });
  } catch (err) { return failFrom(res, err, next); }
});

router.delete(
  '/events/:eventId/day-guide/tips/:index',
  param('eventId').isUUID(),
  param('index').isInt({ min: 0, max: 7 }).toInt(),
  body('expected').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  validate,
  async (req, res, next) => {
    try {
      const out = await dayGuides.removeTip(req.params.eventId, req.params.index, { adminId: req.user.id, expected: req.body?.expected });
      await writeAudit(req, { action: 'day_guide.tip_removed', targetType: 'event', targetId: req.params.eventId, payload: { index: req.params.index, tip: out.removed } });
      return sendOk(res, { guide: out.guide });
    } catch (err) { return failFrom(res, err, next); }
  },
);

module.exports = router;
