const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const c = require('../controllers/meController');

/**
 * /api/v1/me — the signed-in person's saved events, notifications and push
 * devices (the attendee app, 2026-11-24). See controllers/meController.js.
 */
const router = express.Router();
router.use(requireAuth);

// ─── Saved events ──────────────────────────────────────────────────────────
router.get('/saved-events', c.savedEvents);
router.get('/saved-events/ids', c.savedEventIds);
router.put('/saved-events/:eventId', param('eventId').isUUID(), validate, c.saveEvent);
router.delete('/saved-events/:eventId', param('eventId').isUUID(), validate, c.unsaveEvent);

// The kinds of events this person books and saves, for recommendations (2026-12-05).
router.get('/interests', require('../controllers/discoveryEngagementController').interests);

// ─── Notifications ─────────────────────────────────────────────────────────
router.get('/notifications', c.notifications);
router.post(
  '/notifications/read',
  // Exactly one of the two. `all` must be a real JSON true, the way the
  // checkout's acceptTerms is: a string "true" is not a decision.
  body().custom((value) => {
    const all = value?.all === true;
    const ids = Array.isArray(value?.ids) && value.ids.length > 0;
    if (all === ids) throw new Error('Send the notifications to mark, or all: true.');
    return true;
  }),
  body('ids').optional().isArray({ min: 1, max: 100 }),
  body('ids.*').optional().isUUID(),
  validate,
  c.markRead,
);

// A tap on a notification, on the lock screen or in the inbox (2026-12-02):
// counted as "opened" in Admin/Organizer › App notifications.
router.post('/notifications/:id/opened', param('id').isUUID(), validate, c.markOpened);

// News & offers notifications: the person's own yes (Apple 4.5.4, 2026-12-02).
router.get('/notification-settings', c.notificationSettings);
router.put(
  '/notification-settings',
  // A real JSON true or false — never the string "true", which the old check
  // let through and the controller then read as no (review, 2026-12-02).
  body('offers').custom((v) => typeof v === 'boolean').withMessage('Say yes or no to news and offers.'),
  validate,
  c.saveNotificationSettings,
);

// ─── Push devices ──────────────────────────────────────────────────────────
// The same shape the database CHECK holds (push_devices.token), so a bad
// token is a 400 with words here rather than a constraint error there.
const EXPO_TOKEN = /^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

router.post(
  '/push-devices',
  body('token').isString().matches(EXPO_TOKEN).withMessage('That is not a push token.'),
  body('platform').isIn(['ios', 'android']).withMessage('Unknown platform.'),
  validate,
  c.registerDevice,
);
router.delete(
  '/push-devices',
  body('token').isString().matches(EXPO_TOKEN).withMessage('That is not a push token.'),
  validate,
  c.removeDevice,
);

// ─── Delete my account (Apple 5.1.1(v), 2026-12-04) ────────────────────────
// controllers/accountDeletionController.js; migration 20270102090000.
const deletion = require('../controllers/accountDeletionController');
const { confirmed, CONFIRM_WORD } = require('../utils/accountDeletion');
const { makeLimiter } = require('../middleware/rateLimit');

// Per ACCOUNT, not per IP: these guard a password and a 6-digit code, and the
// caller is already signed in. The code also has its own 5-try limit in the
// database (verify_account_deletion_code).
const deletionVerifyLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  name: 'account-deletion-verify',
  keyGenerator: (req) => `user:${req.user?.id}`,
  message: 'Too many tries. Wait a few minutes and try again.',
});
const deletionCodeLimiter = makeLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  name: 'account-deletion-code',
  keyGenerator: (req) => `user:${req.user?.id}`,
  message: 'Too many codes asked for. Wait a while and try again.',
});

router.get('/account-deletion', deletion.check);
router.post('/account-deletion/code', deletionCodeLimiter, deletion.sendCode);
router.post(
  '/account-deletion/verify',
  deletionVerifyLimiter,
  // Exactly one proof: the password, or the emailed code.
  body().custom((value) => {
    const pw = typeof value?.password === 'string' && value.password.length > 0;
    const code = typeof value?.code === 'string' && value.code.trim().length > 0;
    if (pw === code) throw new Error('Send your password or the emailed code.');
    return true;
  }),
  body('password').optional().isString().isLength({ max: 1024 }),
  body('code').optional().isString().isLength({ max: 20 }),
  validate,
  deletion.verifyOwnership,
);
router.delete(
  '/',
  body('confirm').custom((v) => confirmed(v)).withMessage(`Type ${CONFIRM_WORD} to confirm.`),
  // A real JSON boolean, like the notification settings: the string "true"
  // is not someone agreeing to lose their account with tickets on it.
  body('keepTickets').optional().custom((v) => typeof v === 'boolean').withMessage('Say yes or no.'),
  // The proof from /account-deletion/verify; checked in the controller.
  body('verificationToken').isString().isLength({ min: 20, max: 2048 })
    .withMessage('Confirm it is you first, with your password or an emailed code.'),
  validate,
  deletion.remove,
);

module.exports = router;
module.exports.EXPO_TOKEN = EXPO_TOKEN;
