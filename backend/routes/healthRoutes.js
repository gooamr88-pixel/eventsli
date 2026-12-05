const express = require('express');
const { sendOk } = require('../utils/responseEnvelope');

const router = express.Router();

/**
 * Liveness. Deliberately does NOT touch the database.
 *
 * nginx and pm2 use this to decide whether to keep sending traffic. If it
 * queried Postgres, a slow database would take the whole API out of rotation
 * instead of just returning slow responses — turning a degradation into an
 * outage. Readiness (is the DB reachable?) is a separate concern.
 */
router.get('/health', (req, res) => sendOk(res, {
  status: 'ok',
  service: 'eventsli-api',
  env: process.env.NODE_ENV || 'development',
  uptimeSeconds: Math.floor(process.uptime()),
  paymentsEnabled: /^(1|true|yes|on)$/i.test(String(process.env.PAYMENTS_STRIPE_ENABLED || '')),
}));

/**
 * Readiness: the database answers. For the EXTERNAL uptime monitor only — never
 * wire nginx or pm2 to it (see the note above). 503 when the database is
 * unreachable or slower than 2 s; the reason is never included. Cached 10 s.
 */
router.get('/ready', async (req, res) => {
  const { check } = require('../services/readiness');
  // check() catches the database's own failures; this catches anything else
  // (Express 4 does not route a rejected async handler to the error handler).
  const r = await check().catch(() => ({ ok: false }));
  res.set('Cache-Control', 'no-store');
  if (!r.ok) {
    return res.status(503).json({ success: false, data: { status: 'not_ready', database: 'unreachable' } });
  }
  return sendOk(res, { status: 'ready', database: 'ok', latencyMs: r.latencyMs });
});

module.exports = router;
