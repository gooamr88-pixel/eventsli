/**
 * Next.js server instrumentation: Sentry on the Next server (node + edge).
 * A no-op unless SENTRY_DSN is set — the SDK is not even loaded then.
 * Options and privacy rules: src/sentry/options.js.
 */
export async function register() {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import('@sentry/nextjs');
  const { serverOptions } = await import('./sentry/options.js');
  Sentry.init(serverOptions(Sentry));
}

/** Errors thrown while rendering server components, route handlers and the proxy. */
export async function onRequestError(...args) {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import('@sentry/nextjs');
  Sentry.captureRequestError(...args);
}
