// Size the libuv threadpool BEFORE anything touches it — PBKDF2 password
// hashing runs on this pool and the default of 4 makes concurrent logins queue.
// pm2 sets this via ecosystem.config.js; this is the fallback for `node server.js`.
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '16';
}

// Load .env WITHOUT override so real environment variables always win. In
// production pm2 sets NODE_ENV and PORT; `override: true` would let a stale
// local .env flip NODE_ENV back to development and silently disable secure cookies.
require('dotenv').config();

// Sentry, BEFORE Express is required so it can instrument it. A no-op unless
// SENTRY_DSN is set (instrument.js).
require('./instrument');

const app = require('./app');
const logger = require('./utils/logger');

const PORT = process.env.PORT || 5000;
// Production sets HOST=127.0.0.1 (ecosystem.config.js) so the API is reachable
// only through nginx, even if the firewall is ever opened by mistake. Unset, it
// listens on every interface — which local dev needs, because the check-in app
// on a phone reaches this API over the LAN.
const HOST = process.env.HOST || undefined;

const server = app.listen(PORT, HOST, () => {
  logger.info(`Eventsli API listening on ${HOST || ''}:${PORT} (${process.env.NODE_ENV || 'development'})`);

  // BACKEND_URL feeds absolute links inside outgoing email — the QR ticket image
  // most importantly. Unset in production it falls back to localhost, and every
  // buyer gets an image nobody outside this machine can load. Catch it at boot.
  if (process.env.NODE_ENV === 'production' && !process.env.BACKEND_URL) {
    logger.error('BACKEND_URL is not set in production — emailed QR images will point at localhost and fail for every buyer.');
  }

  // Say once, at boot, whether we can actually take money. Otherwise the only
  // way to answer "are payments live?" is to read .env on the server.
  const paymentsOn = /^(1|true|yes|on)$/i.test(String(process.env.PAYMENTS_STRIPE_ENABLED || ''));
  logger.info(`Payments: ${paymentsOn ? 'ENABLED (Stripe)' : 'disabled — manual only'}`);

  // The same for Eventsli AI, with the reason when it is off — and a check that
  // the database half (migration 20261018090000) is there too, because the
  // code without the migration looks exactly like AI switched off.
  const ai = require('./services/ai/config').aiConfig();
  if (!ai.enabled) {
    logger.info(`AI: off — ${ai.reason}`);
  } else {
    logger.info(`AI: ENABLED (${ai.order.join(' → ')})`);
    require('./services/ai/quotaService')
      .status({ organizerId: '00000000-0000-0000-0000-000000000000', cfg: ai })
      .then(() => logger.info('AI: database ready'))
      .catch((err) => logger.error(
        { err: err.message },
        'AI: database NOT ready — apply supabase/migrations/20261018090000_ai_generations.sql. Until then the AI card stays hidden.',
      ));
  }

  // When every ticket code began to be signed with the ES256 key, so a door
  // with no signal can refuse an HS256 code for a ticket that never had one.
  require('./services/qrV2Since').record();

  // Background jobs. Without these an abandoned checkout holds its seats
  // forever — three DB functions sat correct and uncalled until this existed.
  try {
    require('./services/scheduler').start();
  } catch (err) {
    logger.error({ err: err.message }, 'scheduler failed to start');
  }

  /**
   * The browse categories, into memory.
   *
   * They validate `?category=` on the public listing SYNCHRONOUSLY, so until
   * this resolves that validator has to let everything through and let the
   * database answer. Warming here means the window is the first few
   * milliseconds after boot rather than the first request — and it never
   * throws, because an API that refuses to start over a category list is worse
   * than one that loads it lazily.
   */
  require('./services/categoryService').warm();
});

// ─── Graceful shutdown ──────────────────────────────────────────────────────
function gracefulShutdown(signal) {
  logger.info(`${signal} received — draining connections`);
  try { require('./services/scheduler').stop(); } catch { /* never block shutdown */ }
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
  const forceTimer = setTimeout(() => {
    logger.warn(`Forced shutdown after 10s (${signal})`);
    process.exit(1);
  }, 10_000);
  if (forceTimer.unref) forceTimer.unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Unhandled promise rejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception — shutting down');
  // Sentry's own handler has already queued the report; give it up to 2 s to
  // leave before the process goes.
  require('./utils/monitoring').flush(2000).finally(() => {
    server.close(() => process.exit(1));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
});

module.exports = server;
