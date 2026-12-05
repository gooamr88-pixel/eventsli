/**
 * The one door from application code to Sentry.
 *
 * Everything here is a no-op unless instrument.js started Sentry (SENTRY_DSN
 * set), and it never throws: reporting an error must not become a second error.
 * Code calls this module, never @sentry/node directly, so tests and local
 * development never load the SDK.
 */
let sentry = null;
function sdk() {
  if (sentry === null) {
    try {
      const S = require('@sentry/node');
      sentry = S.isInitialized() ? S : false;
    } catch {
      sentry = false;
    }
  }
  return sentry || null;
}

/**
 * Report an exception with optional tags (low-cardinality strings, e.g.
 * { area: 'webhook', job: 'expire-reservations' }) and extra context. Both
 * are scrubbed on the way out like everything else.
 */
function captureException(err, { tags, extra } = {}) {
  const S = sdk();
  if (!S) return;
  try {
    // Passed as capture context, not through withScope: with Sentry v11 inside
    // an instrumented request, tags set on a withScope fork did not reach the
    // event (found by test/sentryEndToEnd.test.js).
    const context = {};
    if (tags) context.tags = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, String(v)]));
    if (extra) context.extra = extra;
    S.captureException(err, context);
  } catch { /* never let reporting fail the caller */ }
}

/** Wait (at most `ms`) for queued reports to leave — before a process exits. */
async function flush(ms = 2000) {
  const S = sdk();
  if (!S) return;
  try { await S.flush(ms); } catch { /* exiting anyway */ }
}

/** Tests only. */
function reset() { sentry = null; }

module.exports = { captureException, flush, reset };
