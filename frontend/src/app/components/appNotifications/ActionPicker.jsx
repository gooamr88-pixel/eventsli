'use client';

import Field from '../forms/Field';
import EventPicker from './EventPicker';

/**
 * What a tap on the notification does (2026-12-02). An organizer's "Your
 * page" is their own organizer page; an admin's opens the page of the chosen
 * event's organizer. A web link is admin-only and must be https.
 */
const OPTIONS = {
  admin: [
    { type: 'event', label: 'Open an event' },
    { type: 'tickets', label: 'Open My Tickets' },
    { type: 'organizer', label: 'Open the organizer’s page' },
    { type: 'url', label: 'Open a web link' },
    { type: 'inbox', label: 'Open the app’s notifications' },
  ],
  organizer: [
    { type: 'event', label: 'Open an event' },
    { type: 'tickets', label: 'Open My Tickets' },
    { type: 'organizer', label: 'Open your organizer page' },
    { type: 'inbox', label: 'Open the app’s notifications' },
  ],
};

/** The event a tap uses: the one chosen here, else the audience's own event. */
const tapEvent = (a, audienceEvent) => (a.pick ? a.event : a.event || audienceEvent) || null;

export function actionPayload(a, audienceEvent, scope) {
  if (a.type === 'event' || (a.type === 'organizer' && scope === 'admin')) {
    const ev = tapEvent(a, audienceEvent);
    return { type: a.type, ...(ev ? { eventId: ev.id } : {}) };
  }
  if (a.type === 'url') return { type: 'url', url: a.url.trim() };
  return { type: a.type };
}

/** Whether the chosen action has what it needs. */
export function actionReady(a, audienceEvent, scope) {
  if (a.type === 'event') return Boolean(tapEvent(a, audienceEvent));
  if (a.type === 'organizer' && scope === 'admin') return Boolean(tapEvent(a, audienceEvent));
  if (a.type === 'url') return /^https:\/\/[^\s/]+\.[^\s]+/.test(a.url.trim());
  return true;
}

export function describeAction(a, eventTitle) {
  switch (a?.type) {
    case 'event': return eventTitle ? `Opens ${eventTitle}` : 'Opens an event';
    case 'tickets': return 'Opens My Tickets';
    case 'organizer': return 'Opens the organizer’s page';
    case 'url': return `Opens ${a.url}`;
    default: return 'Opens the app’s notifications';
  }
}

export default function ActionPicker({ scope, base, value, onChange, audienceEvent }) {
  const set = (patch) => onChange({ ...value, ...patch, touched: true });
  const needsEvent = value.type === 'event' || (value.type === 'organizer' && scope === 'admin');
  const usingAudienceEvent = Boolean(audienceEvent && !value.event && !value.pick);
  return (
    <fieldset className="es-appnote-group">
      <legend className="text-sm font-medium text-ink">4. When someone taps it</legend>
      <div className="es-appnote-pills" role="radiogroup" aria-label="When someone taps it">
        {OPTIONS[scope].map((o) => (
          <label key={o.type} className={`es-appnote-pill${value.type === o.type ? ' is-on' : ''}`}>
            <input type="radio" name="action" value={o.type} checked={value.type === o.type} onChange={() => set({ type: o.type })} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
      {needsEvent && (usingAudienceEvent ? (
        <p className="text-sm text-muted">
          {value.type === 'event' ? `Opens “${audienceEvent.title}”.` : `Opens the page of “${audienceEvent.title}”’s organizer.`}{' '}
          <button type="button" className="es-linkbtn" onClick={() => set({ event: null, pick: true })}>Choose another event</button>
        </p>
      ) : (
        <EventPicker base={base} label={value.type === 'event' ? 'Event to open' : 'Event whose organizer page opens'}
          value={value.event} onChange={(event) => set({ event, pick: true })} />
      ))}
      {value.type === 'url' && (
        <Field label="Web address" type="url" value={value.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://"
          maxLength={500} hint="Opens in the app’s browser. Must start with https://" />
      )}
    </fieldset>
  );
}
