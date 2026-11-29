const express = require('express');
const { body, query, param } = require('express-validator');
const { sendFail } = require('../utils/responseEnvelope');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, requireActiveOrganizer } = require('../middleware/auth');
const c = require('../controllers/organizerController');
const stats = require('../controllers/statsController');
const { SUPPORTED_COUNTRIES } = require('../utils/markets');

const router = express.Router();

// No requireRole here: creating the organizer profile is what GRANTS the
// organizer role, so gating it on already having that role would make it
// unreachable.
// Organization setup — the step before the first event. Factories, not shared
// chains: a validator chain is mutable, and `.optional()` on a shared one would
// quietly make the field optional on POST as well.
const legalNameRule = () => body('legalName').isString().trim().isLength({ min: 2, max: 160 })
  .withMessage('Enter the name of your organization.');
/**
 * Billing details, printed on every commission invoice (20261123110000). An
 * invoice is not issued until they are complete: a billing address, and either
 * "registered for tax" with the number, or "not registered".
 */
const TAX_ID = /^[A-Za-z0-9][A-Za-z0-9 .\/-]{1,38}[A-Za-z0-9]$/;
const billingRules = () => [
  body('billingAddress').optional().isString().trim().isLength({ min: 10, max: 500 })
    .withMessage('Enter the full billing address: street, city, postal code and country (10–500 characters).'),
  body('taxStatus').optional().isIn(['registered', 'not_registered'])
    .withMessage('Say whether the organization is registered for tax (VAT, GST, sales tax).'),
  body('taxId').optional({ values: 'null' }).isString().trim().matches(TAX_ID)
    .withMessage('Enter the tax number as it appears on your registration (3–40 letters, digits, spaces, dots, dashes or slashes).'),
  body('taxId').custom((v, { req }) => {
    if (req.body.taxStatus === 'registered' && !(typeof v === 'string' && v.trim())) {
      throw new Error('Enter the tax number you are registered under.');
    }
    if (v && req.body.taxStatus !== 'registered') {
      throw new Error('A tax number is only kept when the organization is registered for tax.');
    }
    return true;
  }),
];
const descriptionRule = () => body('description').isString().trim().isLength({ min: 20, max: 2000 })
  .withMessage('Describe your organization in a sentence or two (at least 20 characters).');

router.post(
  '/',
  requireAuth,
  body('displayName').isString().trim().isLength({ min: 2, max: 120 })
    .withMessage('Enter the brand name people will see on your events.'),
  legalNameRule(),
  descriptionRule(),
  // `=== true`: the string "false" is truthy.
  body('acceptPolicies').custom((v) => v === true)
    .withMessage('Agree to the organizer agreement to continue.'),
  // Only the markets Eventsli sells in (BRD §07). Any two letters used to be
  // accepted and became the country of the organizer's Stripe account, which
  // cannot be changed afterwards.
  body('country').isString().trim().toUpperCase().isIn(SUPPORTED_COUNTRIES)
    .withMessage('Choose the country your organization is based in.'),
  validate,
  c.create,
);

router.get('/me', requireAuth, c.me);
router.get('/setup-defaults', requireAuth, c.setupDefaults);
// The commission a new event would carry, shown before it is created (2026-11-24).
router.get(
  '/fee-terms',
  requireAuth,
  query('country').isString().trim().isLength({ min: 2, max: 2 }).withMessage('Choose a country.'),
  query('prices').optional().isString().isLength({ max: 60 }),
  validate,
  c.feeTerms,
);

// The dashboard home: every event's numbers in one round trip.
router.get(
  '/dashboard',
  requireAuth,
  requireRole('organizer'),
  query('days').optional().isIn(['7', '30', '90']),
  validate,
  stats.organizerDashboard,
);

// Sold, capacity and revenue per event, for the cards on "Your events".
router.get('/event-figures', requireAuth, requireRole('organizer'), stats.organizerEventFigures);
// Fees & payouts across every event, per currency (2026-11-29).
router.get('/fees', requireAuth, requireRole('organizer'), require('../controllers/feeReportController').forOrganizer);

// A banned organizer keeps READING their profile and payouts, but cannot
// rename themselves or start a payout account — the same line the event
// routes draw with requireActiveOrganizer.
router.patch(
  '/',
  requireAuth,
  requireActiveOrganizer,
  body('displayName').optional().isString().trim().isLength({ min: 2, max: 120 }),
  legalNameRule().optional(),
  descriptionRule().optional(),
  ...billingRules(),
  body('acceptPolicies').optional().isBoolean(),
  validate,
  c.update,
);

// ─── Stripe Connect ────────────────────────────────────────────────────────
// Without these an organizer has no way to attach a payout destination, and
// every checkout for them is refused with nothing in the product to fix it.
router.post('/stripe/onboard', requireAuth, requireActiveOrganizer, c.startStripeOnboarding);
router.get('/stripe/status', requireAuth, c.stripeStatus);

// ─── Manual payment methods ────────────────────────────────────────────────
// An admin without an organizer profile passes requireRole; the handlers scope
// every query by organizer id, so there must be one.
function requireOrganizerProfile(req, res, next) {
  if (req.user?.access?.organizerId) return next();
  return sendFail(res, { status: 404, error: 'NOT_FOUND', message: 'Create your organizer profile first.' });
}

const methodRules = (optional) => {
  const maybe = (chain) => (optional ? chain.optional() : chain);
  return [
    maybe(body('kind')).isIn(['e_transfer', 'bank_transfer', 'cash', 'mobile_money', 'other'])
      .withMessage('Choose the kind of payment.'),
    maybe(body('label')).isString().trim().isLength({ min: 2, max: 80 })
      .withMessage('Give it a short name buyers recognise, e.g. "Interac e-Transfer".'),
    maybe(body('instructions')).isString().trim().isLength({ min: 5, max: 1000 })
      .withMessage('Tell buyers how to pay, e.g. "Send to pay@yourorg.com with your order number".'),
    // 2026-11-24: must a buyer paying this way upload a receipt?
    body('requireProof').optional().isBoolean().withMessage('Say whether a receipt is required.'),
  ];
};

const methods = [requireAuth, requireRole('organizer'), requireOrganizerProfile, requireActiveOrganizer];

// ─── Public profile (2026-11-18) — what buyers see at /o/<slug> ────────────
const profile = require('../controllers/organizerProfileController');
router.get('/public-profile', requireAuth, requireRole('organizer'), requireOrganizerProfile, profile.mine);
router.patch(
  '/public-profile',
  ...methods,
  body('slug').optional().isString().trim().isLength({ min: 2, max: 60 }),
  body('publicEmail').optional({ nullable: true }).isString().trim().isLength({ max: 254 }),
  body('publicPhone').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  body('website').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('social').optional().isObject(),
  validate,
  profile.update,
);
router.post(
  '/public-profile/logo-upload',
  ...methods,
  body('contentType').isIn(['image/jpeg', 'image/png', 'image/webp']).withMessage('Upload a JPEG, PNG or WebP image.'),
  validate,
  profile.logoUpload,
);
router.put(
  '/public-profile/logo',
  ...methods,
  body('path').optional({ nullable: true }).isString().isLength({ max: 300 }),
  validate,
  profile.setLogo,
);

// Event templates (2026-11-19): the organizer's library and Eventsli's shared
// templates (controllers/eventTemplateController.js).
const tpl = require('../controllers/eventTemplateController');
const templateText = () => [
  body('name').optional({ values: 'falsy' }).isString().trim().isLength({ min: 2, max: 80 })
    .withMessage('A template name is 2 to 80 characters.'),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 500 })
    .withMessage('A description is at most 500 characters.'),
];
router.get('/templates', requireAuth, requireRole('organizer'), requireOrganizerProfile, tpl.list);
router.get('/templates/:id', requireAuth, requireRole('organizer'), requireOrganizerProfile, param('id').isUUID(), validate, tpl.get);
router.post('/templates', ...methods, body('eventId').isUUID().withMessage('Choose the event to save.'), ...templateText(), validate, tpl.create);
router.patch('/templates/:id', ...methods, param('id').isUUID(), ...templateText(), validate, tpl.update);
router.delete('/templates/:id', ...methods, param('id').isUUID(), validate, tpl.remove);
router.post('/templates/:id/copy', ...methods, param('id').isUUID(), ...templateText(), validate, tpl.copy);

// The venue map library (2026-11-24): the organizer's saved maps and Eventsli's
// maps of real venues — map only (controllers/venueMapTemplateController.js).
const vmap = require('../controllers/venueMapTemplateController');
const VENUE_KINDS = require('../services/venueMapTemplateService').KINDS;
const venueMapText = () => [
  body('name').optional({ values: 'falsy' }).isString().trim().isLength({ min: 2, max: 80 })
    .withMessage('A map name is 2 to 80 characters.'),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 500 })
    .withMessage('A description is at most 500 characters.'),
  body('venueKind').optional().isIn(VENUE_KINDS).withMessage('Choose a kind of venue.'),
];
const reads = [requireAuth, requireRole('organizer'), requireOrganizerProfile];
router.get('/venue-maps', ...reads, query('eventId').optional().isUUID(), validate, vmap.list);
router.get('/venue-maps/:id', ...reads, param('id').isUUID(), validate, vmap.get);
router.post('/venue-maps', ...methods, body('eventId').isUUID().withMessage('Choose the event whose map to save.'), ...venueMapText(), validate, vmap.create);
router.patch('/venue-maps/:id', ...methods, param('id').isUUID(), ...venueMapText(), validate, vmap.update);
router.delete('/venue-maps/:id', ...methods, param('id').isUUID(), validate, vmap.remove);
router.post('/venue-maps/:id/copy', ...methods, param('id').isUUID(), ...venueMapText(), validate, vmap.copy);
router.post('/venue-maps/:id/used', ...methods, param('id').isUUID(), validate, vmap.used);

// Saved seating-map looks (2026-11-18): the Venue Builder's Map look panel.
router.get('/map-looks', requireAuth, requireRole('organizer'), requireOrganizerProfile, profile.listMapLooks);
router.put(
  '/map-looks',
  ...methods,
  body('looks').isArray({ max: 12 }).withMessage('You can keep up to 12 saved looks.'),
  validate,
  profile.saveMapLooks,
);

router.get('/payment-methods', ...methods, c.listPaymentMethods);

// Sale emails (2026-11-23): every order, a daily summary, or off; and to whom.
// Open to a suspended organizer too — it changes what they are told, nothing else.
const saleEmails = require('../controllers/saleEmailsController');
const settingsAccess = [requireAuth, requireRole('organizer'), requireOrganizerProfile];
router.get('/sale-emails', ...settingsAccess, saleEmails.get);
router.put(
  '/sale-emails',
  ...settingsAccess,
  body('mode').optional().isIn(['each', 'daily', 'off']).withMessage('Choose every sale, a daily summary, or off.'),
  body('toOwner').optional().isBoolean({ strict: true }),
  body('recipients').optional().isArray({ max: 5 }).withMessage('Add at most 5 extra addresses.'),
  body('recipients.*').isString().isLength({ max: 254 }),
  validate,
  saleEmails.save,
);
router.post('/payment-methods', ...methods, ...methodRules(false), validate, c.createPaymentMethod);
router.patch(
  '/payment-methods/:methodId',
  ...methods,
  param('methodId').isUUID(),
  ...methodRules(true),
  body('isActive').optional().isBoolean(),
  validate,
  c.updatePaymentMethod,
);
router.delete('/payment-methods/:methodId', ...methods, param('methodId').isUUID(), validate, c.deletePaymentMethod);

module.exports = router;
