/**
 * Sentry in the browser. NEXT_PUBLIC_SENTRY_DSN is inlined at build time:
 * built without it, this file is an empty function and the SDK is never
 * downloaded by a visitor (the import below is dynamic, and dead when the DSN
 * is absent). Options and privacy rules: src/sentry/options.js.
 */
const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

let routerHook = () => {};

if (DSN) {
  Promise.all([import('@sentry/nextjs'), import('./sentry/options.js')])
    .then(([Sentry, { browserOptions }]) => {
      Sentry.init(browserOptions(DSN, {
        NEXT_PUBLIC_SENTRY_ENVIRONMENT: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
        NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
      }));
      routerHook = Sentry.captureRouterTransitionStart;
    })
    .catch(() => { /* monitoring must never break the page */ });
}

/** Page-to-page navigation timing (Next calls this on every route change). */
export function onRouterTransitionStart(...args) {
  return routerHook(...args);
}
