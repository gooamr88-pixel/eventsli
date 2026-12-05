const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { makeLimiter } = require('../middleware/rateLimit');
const categoryService = require('../services/categoryService');
const { LIMITS } = require('../utils/appListings');
const c = require('../controllers/appListingController');

/**
 * /me/listings — events posted from the attendee app (2026-12-05).
 * See controllers/appListingController.js for what makes them different.
 *
 * Signed in, nothing more: the host profile the controller needs is checked
 * there, so "set up your host profile first" can be said in words rather than
 * as a 403 from requireRole.
 */
const router = express.Router();
router.use(requireAuth);

/**
 * Writes, per account. Far above a person posting a few events and fixing
 * typos (each edit is a request), far below a script filling the queue —
 * which the per-day and waiting limits refuse anyway.
 */
const writeLimiter = makeLimiter({
  name: 'app-listings',
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => `app-listings|${req.user?.id || req.ip}`,
  message: 'Too many changes in a short time. Wait a few minutes and try again.',
});

function isTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: String(value) }).format(0);
    return true;
  } catch {
    return false;
  }
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function fieldRules({ partial }) {
  const req = (chain) => (partial ? chain.optional() : chain);
  const optionalText = (field, max, message) => body(field).optional({ values: 'null' })
    .isString().trim().isLength({ max }).withMessage(message);
  return [
    req(body('title')).isString().trim()
      .isLength({ min: LIMITS.TITLE.min, max: LIMITS.TITLE.max })
      .withMessage(`Give the event a name (${LIMITS.TITLE.min}–${LIMITS.TITLE.max} characters).`),
    req(body('description')).isString().trim()
      .isLength({ min: LIMITS.DESCRIPTION.min, max: LIMITS.DESCRIPTION.max })
      .withMessage(`Say what the event is in a sentence or two (at least ${LIMITS.DESCRIPTION.min} characters).`),
    req(body('category')).isString().custom(categoryService.assertKnownSlug),
    req(body('timezone')).isString().custom(isTimeZone).withMessage('Choose where the event is.'),
    req(body('startLocal')).matches(LOCAL).withMessage('Choose a start date and time.'),
    req(body('endLocal')).matches(LOCAL).withMessage('Choose an end date and time.'),
    req(body('city')).isString().trim().isLength({ min: 1, max: 120 })
      .withMessage('Add the city — it is what puts the event in “near me”.'),
    optionalText('venueName', 200, 'A venue name is at most 200 characters.'),
    optionalText('venueAddress', 300, 'An address is at most 300 characters.'),
    optionalText('venuePlaceId', 255, 'That venue could not be used. Search for it again.'),
    body('venueLat').optional({ values: 'null' }).isFloat({ min: -90, max: 90 }),
    body('venueLng').optional({ values: 'null' }).isFloat({ min: -180, max: 180 }),
  ];
}

const id = [param('listingId').isUUID().withMessage('That listing does not exist.')];

router.get('/start', c.start);
router.get('/', c.list);
router.get('/:listingId', ...id, validate, c.get);
router.post('/', writeLimiter, ...fieldRules({ partial: false }), validate, c.create);
router.patch('/:listingId', writeLimiter, ...id, ...fieldRules({ partial: true }), validate, c.update);
router.post(
  '/:listingId/submit',
  writeLimiter,
  ...id,
  body('declaration').isObject().withMessage('Answer each part of the content question.'),
  body('acceptTerms').isBoolean({ strict: true }),
  validate,
  c.submit,
);
router.post('/:listingId/withdraw', writeLimiter, ...id, validate, c.withdraw);
router.post('/:listingId/take-down', writeLimiter, ...id, validate, c.takeDown);
// Sell tickets for a live listing: a ticketed draft to finish on the website.
router.post('/:listingId/convert', writeLimiter, ...id, validate, c.convert);
router.delete('/:listingId', writeLimiter, ...id, validate, c.remove);

module.exports = router;
