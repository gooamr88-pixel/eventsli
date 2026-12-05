/**
 * Sentry options for the website (docs/PRODUCTION-READINESS-PLAN.md §2).
 *
 * OFF unless a DSN is set:
 *   SENTRY_DSN               the Next SERVER (frontend/.env on the box)
 *   NEXT_PUBLIC_SENTRY_DSN   the BROWSER — the same value (a DSN is public by
 *                            design). Inlined at build time: rebuild to change.
 *   SENTRY_ENVIRONMENT / NEXT_PUBLIC_SENTRY_ENVIRONMENT   production | staging
 *
 * The browser sends to OUR origin at TUNNEL_PATH (no new CSP domain, and ad
 * blockers do not drop it); the Next server forwards only envelopes for its
 * own DSN (serveTunnelIntegration).
 *
 * Privacy, twice: the SDK's collection switches, then the scrubber on every
 * event, span and breadcrumb. The BROWSER also removes record ids (D2: ids only
 * in server reports). No Session Replay, ever — it records the screen,
 * checkout forms included.
 */
import { scrubEvent, scrubBreadcrumb, scrubSpan, DATA_COLLECTION } from './scrub.js';

export const TUNNEL_PATH = '/monitoring';

function rate(raw, fallback) {
  const n = Number.parseFloat(raw ?? '');
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

function common({ keepIds }) {
  const opts = { keepIds };
  return {
    dataCollection: DATA_COLLECTION,
    beforeSend: (event) => scrubEvent(event, opts),
    beforeSendSpan: (span) => scrubSpan(span, opts),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb, opts),
  };
}

/** For the Next server (node and edge runtimes). */
export function serverOptions(Sentry, env = process.env) {
  return {
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development',
    tracesSampleRate: rate(env.SENTRY_TRACES_SAMPLE_RATE, 0.1),
    ...common({ keepIds: true }),
    // Only the node server answers the browser's tunnel; the edge runtime
    // has no socket to forward from.
    integrations: env.NEXT_RUNTIME === 'nodejs' ? [Sentry.serveTunnelIntegration({ path: TUNNEL_PATH })] : [],
  };
}

/** For the browser. */
export function browserOptions(dsn, env = {}) {
  return {
    dsn,
    environment: env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || 'production',
    tracesSampleRate: rate(env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, 0.1),
    tunnel: { path: TUNNEL_PATH },
    ...common({ keepIds: false }),
    // Errors from browser extensions and injected scripts are not ours.
    denyUrls: [/^chrome-extension:\/\//, /^moz-extension:\/\//, /^safari-(web-)?extension:\/\//],
    ignoreErrors: ['ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications'],
  };
}
