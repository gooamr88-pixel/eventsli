/**
 * Sentry for the API — loaded FIRST by server.js, before Express is required,
 * so its instrumentation can hook in (docs/PRODUCTION-READINESS-PLAN.md §2).
 *
 * OFF unless SENTRY_DSN is set. Without it @sentry/node is never even
 * required: local development, CI and the test suite run exactly as before.
 *
 *   SENTRY_DSN           from the eventsli-api project (backend/.env only)
 *   SENTRY_ENVIRONMENT   production | staging (default: NODE_ENV)
 *   SENTRY_RELEASE       optional; default: the REVISION file the deploy
 *                        script writes, so errors name the deploy that caused them
 *   SENTRY_TRACES_SAMPLE_RATE  default 0.1
 *
 * Privacy is enforced twice — the SDK's own collection switches, then a
 * scrubber on every event (utils/sentryScrub.js). Never sendDefaultPii.
 * test/sentryEndToEnd.test.js runs the real SDK with options() and inspects
 * exactly what would be sent.
 */
const fs = require('node:fs');
const path = require('node:path');

function release() {
  if (process.env.SENTRY_RELEASE) return process.env.SENTRY_RELEASE;
  for (const p of [path.join(__dirname, '..', 'REVISION'), path.join(__dirname, 'REVISION')]) {
    try { return fs.readFileSync(p, 'utf8').trim().slice(0, 64) || undefined; } catch { /* next */ }
  }
  return undefined;
}

function sampleRate() {
  const n = Number.parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE ?? '0.1');
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.1;
}

/** Everything passed to Sentry.init, apart from the transport. */
function options() {
  const { scrubEvent, scrubBreadcrumb, scrubSpan, DATA_COLLECTION } = require('./utils/sentryScrub');
  const Sentry = require('@sentry/node');
  return {
    // v11's Express integration reports every next(err) itself, BEFORE our
    // error handler runs — untagged, and its event then makes Dedupe drop
    // ours (found by test/sentryEndToEnd.test.js). Off: app.js's error handler
    // is the one reporter, it knows a 4xx refusal from a real 500, and it tags
    // the area. Same name, so this replaces the default integration.
    integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release: release(),
    tracesSampleRate: sampleRate(),
    dataCollection: DATA_COLLECTION,
    beforeSend: (event) => scrubEvent(event),
    // v11 streams spans (traceLifecycle 'stream', the default): every span
    // passes through here. (beforeSendTransaction is ignored in that mode.)
    beforeSendSpan: (span) => scrubSpan(span),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    // Expected refusals are answered 4xx and never reach the 500 path that
    // reports; listed only as a backstop.
    ignoreErrors: ['Not allowed by CORS'],
  };
}

function start() {
  if (!process.env.SENTRY_DSN) return false;
  require('@sentry/node').init(options());
  return true;
}

module.exports = { started: start(), options, release, sampleRate };
