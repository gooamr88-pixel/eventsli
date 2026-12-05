'use client';

import { useEffect } from 'react';
import { reportBoundaryError } from '../sentry/report';

/**
 * The boundary of last resort: an error in the ROOT layout itself, where
 * app/error.jsx cannot help because the layout it renders inside is what broke.
 * Next replaces the whole document with this, so it brings its own <html> and
 * <body> and cannot rely on the site's stylesheet having loaded — hence the
 * few plain inline styles.
 *
 * Before this file existed such an error showed Next's bare default page and
 * was reported nowhere.
 */
export default function GlobalError({ error, reset }) {
  useEffect(() => {
    console.error(error);
    reportBoundaryError(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: '3rem 1.5rem', color: '#1a1a1a' }}>
        <main style={{ maxWidth: '32rem', margin: '0 auto' }}>
          <p style={{ textTransform: 'uppercase', letterSpacing: '0.08em', fontSize: '0.8rem', color: '#b3261e' }}>
            Something broke
          </p>
          <h1 style={{ fontSize: '1.75rem', margin: '0.5rem 0 1rem' }}>This page could not load.</h1>
          <p style={{ fontSize: '1.05rem', lineHeight: 1.5 }}>
            It is our fault, not yours. Try again, or come back in a few minutes.
          </p>
          <p style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button type="button" onClick={reset} style={{ padding: '0.7rem 1.2rem', fontSize: '1rem', cursor: 'pointer' }}>
              Try again
            </button>
            <a href="/events" style={{ padding: '0.7rem 1.2rem', fontSize: '1rem' }}>Back to events</a>
          </p>
          {error?.digest && (
            <p style={{ fontFamily: 'ui-monospace, monospace', fontSize: '0.8rem', color: '#666', marginTop: '2rem' }}>
              Reference: {error.digest}
            </p>
          )}
        </main>
      </body>
    </html>
  );
}
