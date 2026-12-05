/**
 * Report an error caught by a React error boundary. A no-op without
 * NEXT_PUBLIC_SENTRY_DSN, and the SDK is only loaded when it is set (dynamic
 * import, dead code without a DSN). Never throws.
 */
export function reportBoundaryError(error) {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  import('@sentry/nextjs')
    .then((Sentry) => Sentry.captureException(error, { tags: { area: 'boundary' } }))
    .catch(() => {});
}
