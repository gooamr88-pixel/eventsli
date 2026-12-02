const express = require('express');
const { param, query } = require('express-validator');
const validate = require('../../middleware/validate');
const { makeLimiter } = require('../../middleware/rateLimit');
const { AUDIENCES, ACTIONS } = require('../../services/appBroadcasts');
const { audienceRules, actionRules, words, when } = require('../appNotificationRules');
const c = require('../../controllers/appBroadcastController').admin;

/**
 * Admin › App notifications (2026-12-02): write and send a notification to
 * app users. Under the admin guard in routes/admin/index.js; mount it only
 * there. Every send and cancel is audited (admin_audit).
 */
const router = express.Router();

// Counting an audience can read every paid order of a city's events.
const previewLimit = makeLimiter({ name: 'app-notify-admin-preview', windowMs: 15 * 60_000, max: 60 });
// A test reaches only the admin's own phones; still, not a loop.
const testLimit = makeLimiter({ name: 'app-notify-admin-test', windowMs: 15 * 60_000, max: 20 });

const AUDIENCE = audienceRules(AUDIENCES.admin);
const ACTION = actionRules(ACTIONS.admin);

router.get('/app-notifications', c.list);
router.get('/app-notifications/events', query('q').optional().isString().isLength({ max: 80 }), validate, c.events);
router.post('/app-notifications/preview', previewLimit, ...AUDIENCE, validate, c.preview);
router.post('/app-notifications/test', testLimit, ...words, ...ACTION, validate, c.test);
router.post('/app-notifications', ...AUDIENCE, ...ACTION, ...words, ...when, validate, c.create);
router.post('/app-notifications/:id/cancel', param('id').isUUID(), validate, c.cancel);

module.exports = router;
