'use client';

import { useState } from 'react';

/**
 * The notification as it lands on an iPhone lock screen (2026-12-05, owner:
 * "make it professional and amazing"): a phone with today's date and time,
 * the Eventsli app icon (the yellow ticket "E" of attendee/assets/images/
 * icon.png, drawn here so it stays sharp) and the words, three lines at most,
 * as iOS cuts them. Decorative apart from the words, which a screen reader
 * gets once through the label.
 */

export function AppIcon({ size = 38 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false" className="es-anc-appicon">
      <rect width="64" height="64" rx="14" fill="#111018" />
      <path d="M17 15h30a4 4 0 0 1 4 4v8.5a4.5 4.5 0 0 0 0 9V45a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4v-8.5a4.5 4.5 0 0 0 0-9V19a4 4 0 0 1 4-4Z" fill="#ffcc00" />
      <path d="M25 21.5h14v5H30.5v3.4H37v4.4h-6.5v3.6H39v5H25Z" fill="#111018" />
    </svg>
  );
}

export default function PhonePreview({ title, body }) {
  // Read once, so the clock does not tick under the person typing.
  const [now] = useState(() => new Date());
  const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
  const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const t = title.trim();
  const b = body.trim();
  return (
    <figure className="es-anc-phone" aria-label={`Preview on a lock screen: ${t || 'no title yet'}. ${b || ''}`}>
      <div className="es-anc-phone__screen" aria-hidden="true">
        <span className="es-anc-phone__island" />
        {/* The server's clock and zone are not the viewer's: React keeps the browser's. */}
        <p className="es-anc-phone__date" suppressHydrationWarning>{date}</p>
        <p className="es-anc-phone__time" suppressHydrationWarning>{time}</p>
        <div className="es-anc-push">
          <AppIcon />
          <div className="fx-min0">
            <p className="es-anc-push__head"><span>Eventsli</span><span>now</span></p>
            <p className={`es-anc-push__title${t ? '' : ' is-empty'}`}>{t || 'Your title'}</p>
            <p className={`es-anc-push__body${b ? '' : ' is-empty'}`}>{b || 'Your message appears here, the way people will see it.'}</p>
          </div>
        </div>
      </div>
    </figure>
  );
}
