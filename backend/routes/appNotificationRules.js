const { body } = require('express-validator');

/**
 * The request shapes for app notifications, shared by the admin and the
 * organizer routes (routes/admin/appNotificationRoutes.js,
 * routes/organizerAppNotificationRoutes.js). What each scope may CHOOSE is the
 * service's job (services/appBroadcasts.js); this only refuses malformed input
 * with words.
 */
function audienceRules(types) {
  return [
    body('kind').optional().isIn(['update', 'offer']).withMessage('Choose the kind: an event update, or news & offers.'),
    body('audience').isObject().withMessage('Choose who gets it.'),
    body('audience.type').isIn(types).withMessage('Choose who gets it.'),
    body('audience.eventId').optional({ values: 'null' }).isUUID(),
    body('audience.city').optional({ values: 'null' }).isString().isLength({ max: 120 }),
    body('audience.category').optional({ values: 'null' }).isString().isLength({ max: 60 }),
  ];
}

function actionRules(types) {
  return [
    body('action').optional({ values: 'null' }).isObject(),
    body('action.type').optional().isIn(types).withMessage('Choose what a tap opens.'),
    body('action.eventId').optional({ values: 'null' }).isUUID(),
    body('action.url').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  ];
}

const words = [
  body('title').isString().trim().isLength({ min: 1, max: 65 }).withMessage('The title needs 1 to 65 characters.'),
  body('body').isString().trim().isLength({ min: 1, max: 240 }).withMessage('The message needs 1 to 240 characters.'),
];

const when = [body('scheduledAt').optional({ values: 'null' }).isISO8601()];

module.exports = { audienceRules, actionRules, words, when };
