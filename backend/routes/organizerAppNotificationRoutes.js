const express = require('express');
const { body, param, query } = require('express-validator');
const validate = require('../middleware/validate');
const { sendFail } = require('../utils/responseEnvelope');
const { requireAuth, requireRole, requireActiveOrganizer } = require('../middleware/auth');
const { makeLimiter } = require('../middleware/rateLimit');
const c = require('../controllers/appBroadcastController').organizer;

/**
 * /api/v1/organizer/app-notifications (2026-12-02): an organizer's own app
 * notifications, to people holding tickets for THEIR events only, at most
 * three a day (services/appBroadcasts.js). Same guard chain as the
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

const AUDIENCE = [
  body('audience').isObject().withMessage('Choose who gets it.'),
  body('audience.type').isIn(['event_holders', 'my_buyers']).withMessage('Choose who gets it.'),
  body('audience.eventId').optional({ values: 'null' }).isUUID(),
  body('eventId').optional({ values: 'null' }).isUUID(),
];

router.get('/', c.list);
router.get('/events', query('q').optional().isString().isLength({ max: 80 }), validate, c.events);
router.post('/preview', previewLimit, ...AUDIENCE, validate, c.preview);
router.post(
  '/',
  requireActiveOrganizer,
  ...AUDIENCE,
  body('title').isString().trim().isLength({ min: 1, max: 65 }).withMessage('The title needs 1 to 65 characters.'),
  body('body').isString().trim().isLength({ min: 1, max: 240 }).withMessage('The message needs 1 to 240 characters.'),
  body('scheduledAt').optional({ values: 'null' }).isISO8601(),
  validate,
  c.create,
);
router.post('/:id/cancel', param('id').isUUID(), validate, c.cancel);

module.exports = router;
