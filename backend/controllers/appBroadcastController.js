const { sendOk, sendFail } = require('../utils/responseEnvelope');
const { writeAudit } = require('../services/auditService');
const svc = require('../services/appBroadcasts');

/**
 * App notifications sent by hand — admin (/api/v1/admin/app-notifications)
 * and organizer (/api/v1/organizer/app-notifications). One controller, two
 * scopes: the route decides which, and the service enforces what each may
 * reach and do (services/appBroadcasts.js).
 */

const adminScope = () => ({ sender: 'admin', organizerId: null });
const organizerScope = (req) => ({ sender: 'organizer', organizerId: req.user.access.organizerId });

/** A refusal the service named (status + code) is the client's answer; anything else is ours. */
function handled(fn) {
  return async (req, res, next) => {
    try {
      return await fn(req, res);
    } catch (err) {
      if (err && err.code && err.status) return sendFail(res, { status: err.status, error: err.code, message: err.message });
      return next(err);
    }
  };
}

const input = (req) => ({
  kind: req.body.kind || 'update',
  title: req.body.title,
  body: req.body.body,
  audience: req.body.audience || {},
  action: req.body.action || null,
  scheduledAt: req.body.scheduledAt || null,
});

function build(scopeOf, { audit }) {
  return {
    list: handled(async (req, res) => sendOk(res, await svc.list(scopeOf(req)))),
    events: handled(async (req, res) => sendOk(res, await svc.events(scopeOf(req), req.query.q))),
    preview: handled(async (req, res) => sendOk(res, await svc.preview(scopeOf(req), input(req)))),
    test: handled(async (req, res) => sendOk(res, await svc.test(scopeOf(req), input(req), req.user.id))),
    create: handled(async (req, res) => {
      const made = await svc.create(scopeOf(req), input(req), req.user.id);
      if (audit) {
        await writeAudit(req, {
          action: 'app_notification.send', targetType: 'app_broadcast', targetId: made.id,
          payload: { kind: made.kind, title: made.title, audience: made.audience, action: made.action, scheduledAt: made.scheduledAt },
        });
      }
      return sendOk(res, made, { status: 201 });
    }),
    cancel: handled(async (req, res) => {
      const out = await svc.cancel(scopeOf(req), req.params.id);
      if (audit) await writeAudit(req, { action: 'app_notification.cancel', targetType: 'app_broadcast', targetId: req.params.id });
      return sendOk(res, out);
    }),
  };
}

module.exports = {
  admin: build(adminScope, { audit: true }),
  organizer: build(organizerScope, { audit: false }),
};
