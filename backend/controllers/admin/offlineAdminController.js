const offline = require('../../services/offlineCheckoutService');
const { writeAudit } = require('../../services/auditService');
const { sendOk, sendFail, ERROR_STATUS } = require('../../utils/responseEnvelope');

/**
 * Admin › Offline payments — tidying the list (2026-11-29: "I cannot download /
 * archive / delete"). The same database rules as the organizer's: archive any
 * closed reservation; delete only one that never took money (cancelled or
 * expired, no order). Each is in the payment log, and in the audit log.
 */
function failed(res, next, err) {
  if (err.code && ERROR_STATUS[err.code]) {
    return sendFail(res, { status: ERROR_STATUS[err.code], error: err.code, message: err.message });
  }
  return next(err);
}

// POST /admin/offline-payments/archive   { ids, archived }
async function archive(req, res, next) {
  try {
    const archived = req.body.archived !== false;
    const result = await offline.setArchived({ ids: req.body.ids, archived, organizerId: null, actorId: req.user.id, role: 'admin' });
    await writeAudit(req, {
      action: archived ? 'offline.archived' : 'offline.unarchived', targetType: 'offline_payment', targetId: null,
      payload: { ids: req.body.ids, ...result },
    });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

// POST /admin/offline-payments/delete   { ids, reason, confirm: 'DELETE' }
async function remove(req, res, next) {
  try {
    const result = await offline.deleteMany({
      ids: req.body.ids, organizerId: null, actorId: req.user.id, role: 'admin', reason: req.body.reason,
    });
    await writeAudit(req, {
      action: 'offline.deleted', targetType: 'offline_payment', targetId: null,
      payload: { ids: req.body.ids, ...result, reason: String(req.body.reason).trim() },
    });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

module.exports = { archive, remove };
