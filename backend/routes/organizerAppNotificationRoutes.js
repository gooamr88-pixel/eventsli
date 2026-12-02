const express = require('express');
const { param, query } = require('express-validator');
const validate = require('../middleware/validate');
const { sendFail } = require('../utils/responseEnvelope');
const { requireAuth, requireRole, requireActiveOrganizer } = require('../middleware/auth');
const { makeLimiter } = require('../middleware/rateLimit');
const { AUDIENCES, ACTIONS } = require('../services/appBroadcasts');
const { audienceRules, actionRules, words, when } = require('./appNotificationRules');
const c = require('../controllers/appBroadcastController').organizer;

/**
 * /api/v1/organizer/app-notifications (2026-12-02): an organizer's own app
 * notifications, to people holding tickets for or saving THEIR events only,
 * at most three a day (services/appBroadcasts.js). Same guard chain as the
 * organizer's text messages: signed in, organizer role, an organizer profile
 * (every query is scoped by its id), and not banned to send.
 */
const router = express.Router();

function requireOrganizerProfile(req, res, next) {
  if (req.user?.access?.organizerId) return next();
  return sendFail(res, { status: 404, error: 'NOT_FOUND', message: 'Create your organizer profile first.' });
}
router.use(requireAuth, requireRole('organizer'), requireOrganizerProfile);

const previewLimit = makeLimiter({ name: 'app-notify-organizer-preview', windowMs: 15 * 60_000, max: 30 });
const testLimit = makeLimiter({ name: 'app-notify-organizer-test', windowMs: 15 * 60_000, max: 10 });

const AUDIENCE = audienceRules(AUDIENCES.organizer);
const ACTION = actionRules(ACTIONS.organizer);

router.get('/', c.list);
router.get('/events', query('q').optional().isString().isLength({ max: 80 }), validate, c.events);
router.post('/preview', previewLimit, ...AUDIENCE, validate, c.preview);
router.post('/test', testLimit, ...words, ...ACTION, validate, c.test);
router.post('/', requireActiveOrganizer, ...AUDIENCE, ...ACTION, ...words, ...when, validate, c.create);
router.post('/:id/cancel', param('id').isUUID(), validate, c.cancel);

module.exports = router;
