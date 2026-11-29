const express = require('express');
const { body, param, query } = require('express-validator');
const validate = require('../../middleware/validate');
const { requireRole } = require('../../middleware/auth');
const logs = require('../../controllers/admin/logController');
const { KEYS } = require('../../services/logService');

/**
 * Admin › Logs (2026-11-29). Admins read and download; super admins archive,
 * delete, set automatic archiving and remove archive files — each with a
 * reason and a typed word, as the audit log's own "Clear" already asks.
 *
 * Guarded by routes/admin/index.js (requireAuth + admin). Mount it only there.
 */
const router = express.Router();

const logParam = param('log').isIn(KEYS).withMessage('That log does not exist.');
const dateRange = [
  query('from').optional().isISO8601().withMessage('from must be a date.'),
  query('to').optional().isISO8601().withMessage('to must be a date.'),
];
const format = query('format').optional().isIn(['csv', 'json']);
const days = body('days').isInt({ min: 0, max: 36500 }).withMessage('Choose how old the entries must be.');
const reason = body('reason').isString().trim().isLength({ min: 10, max: 500 })
  .withMessage('Say why, in at least 10 characters.');
const typed = (word) => body('confirm').equals(word).withMessage(`Type ${word} to confirm.`);

router.get('/logs', logs.overview);
// Before '/logs/:log/…' — 'download-all' is not a log.
router.get('/logs/download-all', format, ...dateRange, validate, logs.downloadAll);
router.get('/logs/:log/preview', logParam, query('days').optional().isInt({ min: 0, max: 36500 }), ...dateRange, validate, logs.preview);
router.get('/logs/:log/download', logParam, format, ...dateRange, validate, logs.download);

router.post('/logs/:log/archive', requireRole('super_admin'), logParam, days, reason, typed('ARCHIVE'), validate, logs.archive);
router.post('/logs/:log/delete', requireRole('super_admin'), logParam, days, reason, typed('DELETE'), validate, logs.remove);
router.put(
  '/logs/:log/rule',
  requireRole('super_admin'),
  logParam,
  body('days').optional({ values: 'null' }).isInt({ min: 1, max: 36500 }).withMessage('Choose a number of days, or turn it off.'),
  validate,
  logs.setRule,
);

router.get('/log-archives', query('log').optional().isIn(KEYS), validate, logs.archives);
router.get(
  '/log-archives/:archiveId/download',
  param('archiveId').isUUID(),
  query('format').optional().isIn(['jsonl.gz', 'csv', 'json']),
  validate,
  logs.archiveDownload,
);
router.delete('/log-archives/:archiveId', requireRole('super_admin'), param('archiveId').isUUID(), reason, typed('DELETE'), validate, logs.archiveDelete);

module.exports = router;
