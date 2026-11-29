const express = require('express');
const { param, query } = require('express-validator');
const validate = require('../../middleware/validate');
const insight = require('../../controllers/admin/insightController');
const events = require('../../controllers/admin/eventAdminController');
const categoryService = require('../../services/categoryService');

/**
 * The admin console's read side (BRD §19, §20): the overview, every event and
 * every organizer. Actions stay in approvalRoutes and userRoutes — this router
 * has no write in it, which is a property worth keeping.
 *
 * Guarded by routes/admin/index.js (requireAuth + admin). Mount it only there.
 */
const router = express.Router();

const STATUSES = ['draft', 'pending_review', 'rejected', 'published', 'suspended', 'cancelled', 'completed', 'archived'];

router.get('/overview', query('days').optional().isIn(['7', '30', '90']), validate, insight.overview);

router.get(
  '/events',
  query('status').optional().isIn(STATUSES),
  query('organizerId').optional().isUUID(),
  // `now` — started and not yet ended. A live event matched neither of the
  // other two, so the one an admin most needs to find was in no list.
  query('when').optional().isIn(['upcoming', 'now', 'past', 'current']),
  // The same validator the public listing uses: a real category or a 400.
  query('category').optional().custom(categoryService.assertKnownSlug),
  validate,
  events.list,
);

router.get('/events/:eventId', param('eventId').isUUID(), validate, events.detail);

router.get(
  '/organizers',
  query('banned').optional().isIn(['true', 'false']),
  query('payouts').optional().isIn(['ready', 'missing']),
  validate,
  insight.organizers,
);

// Payments taken outside Stripe, platform-wide, with the commission owed on
// each (2026-11-29). Read-only, like the rest of this router.
router.get(
  '/offline-payments',
  query('status').optional().isIn(['awaiting', 'paid', 'expired', 'cancelled', 'voided', 'refunded']),
  query('organizerId').optional().isUUID(),
  query('eventId').optional().isUUID(),
  query('since').optional().isISO8601(),
  query('q').optional().isString().isLength({ max: 200 }),
  query('archived').optional().isIn(['exclude', 'only', 'include']),
  validate,
  insight.offlinePayments,
);
router.get(
  '/offline-payments/export',
  query('status').optional().isIn(['awaiting', 'paid', 'expired', 'cancelled', 'voided', 'refunded']),
  query('organizerId').optional().isUUID(),
  query('eventId').optional().isUUID(),
  query('since').optional().isISO8601(),
  query('q').optional().isString().isLength({ max: 200 }),
  query('archived').optional().isIn(['exclude', 'only', 'include']),
  validate,
  insight.offlinePaymentsExport,
);
router.get('/offline-payments/:offlineId', param('offlineId').isUUID(), validate, insight.offlinePayment);

module.exports = router;
