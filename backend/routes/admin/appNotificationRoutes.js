const express = require('express');
const { body, param, query } = require('express-validator');
const validate = require('../../middleware/validate');
const { makeLimiter } = require('../../middleware/rateLimit');
const c = require('../../controllers/appBroadcastController').admin;

/**
 * Admin › App notifications (2026-12-02): write and send a notification to
 * app users. Under the admin guard in routes/admin/index.js; mount it only
 * there. Every send and cancel is audited (admin_audit).
 */
const router = express.Router();

// Counting an audience can read every paid order of a city's events.
const previewLimit = makeLimiter({ name: 'app-notify-admin-preview', windowMs: 15 * 60_000, max: 60 });

const AUDIENCE = [
  body('audience').isObject().withMessage('Choose who gets it.'),
  body('audience.type').isIn(['all_app', 'event_holders', 'event_savers', 'event_all', 'city']).withMessage('Choose who gets it.'),
  body('audience.eventId').optional({ values: 'null' }).isUUID(),
  body('audience.city').optional({ values: 'null' }).isString().isLength({ max: 120 }),
  body('eventId').optional({ values: 'null' }).isUUID(),
];

router.get('/app-notifications', c.list);
router.get('/app-notifications/events', query('q').optional().isString().isLength({ max: 80 }), validate, c.events);
router.post('/app-notifications/preview', previewLimit, ...AUDIENCE, validate, c.preview);
router.post(
  '/app-notifications',
  ...AUDIENCE,
  body('title').isString().trim().isLength({ min: 1, max: 65 }).withMessage('The title needs 1 to 65 characters.'),
  body('body').isString().trim().isLength({ min: 1, max: 240 }).withMessage('The message needs 1 to 240 characters.'),
  body('scheduledAt').optional({ values: 'null' }).isISO8601(),
  validate,
  c.create,
);
router.post('/app-notifications/:id/cancel', param('id').isUUID(), validate, c.cancel);

module.exports = router;
