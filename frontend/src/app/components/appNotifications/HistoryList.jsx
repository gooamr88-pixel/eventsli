'use client';

import { describeAction } from './ActionPicker';

/**
 * Sent and scheduled app notifications, with their results (2026-12-02):
 * how many people the audience held, how many got it, on how many phones,
 * how many opened it (tapped it on the lock screen or in the inbox) and the
 * open rate. An offer also says how many were skipped — no yes to news &
 * offers, or already sent one in the last day. "Phones" leaves out pushes
 * Apple or Google refused after Expo took them (push receipts, 2026-12-03).
 */
const STATUS = {
  scheduled: { label: 'Scheduled', tone: 'info' },
  sending: { label: 'Sending…', tone: 'info' },
  sent: { label: 'Sent', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
};

export function describeAudience(a, eventTitle) {
  switch (a?.type) {
    case 'all_app': return 'Everyone with the app';
    case 'upcoming_holders': return 'Everyone with upcoming tickets';
    case 'event_holders': return `Ticket holders of ${eventTitle || 'an event'}`;
    case 'event_savers': return `People who saved ${eventTitle || 'an event'}`;
    case 'event_all': return `Ticket holders and savers of ${eventTitle || 'an event'}`;
    case 'city': return `Ticket holders in ${a.city}`;
    case 'category': return `Ticket holders of ${a.category} events`;
    case 'past_attendees': return 'People who came to your past events';
    case 'org_savers': return 'People who saved your events';
    case 'my_buyers': return 'Everyone who bought from you';
    default: return 'Unknown audience';
  }
}

const n = (v) => Number(v || 0).toLocaleString();
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function HistoryList({ items, onCancel }) {
  if (!items.length) return <p className="text-sm text-muted">Nothing sent yet.</p>;
  return (
    <ul className="fx-stack fx-stack--sm">
      {items.map((b) => {
        // Reached somebody: the results show, whatever happened after (a send
        // cut off part way is resumed; one that gave up still reached these).
        const reached = Number(b.recipients) > 0;
        // Went out to nobody (2026-12-05): never "Sent" — that read as lost in the app.
        const nobody = b.status === 'sent' && !reached;
        const s = b.status === 'failed' && reached ? { label: 'Partly sent', tone: 'warning' }
          : nobody ? { label: 'Reached nobody', tone: 'warning' }
            : STATUS[b.status] || STATUS.scheduled;
        const rate = reached && b.opened !== null ? Math.round((b.opened / b.recipients) * 100) : null;
        return (
          <li key={b.id} className="es-card fx-stack fx-stack--sm p-4">
            <div className="fx-row fx-row--between items-start gap-2">
              <div className="fx-min0">
                <p className="font-medium text-ink fx-break">{b.title}</p>
                <p className="text-sm text-muted">
                  <span className={`es-appnote-kind es-appnote-kind--${b.kind}`}>{b.kind === 'offer' ? 'News & offers' : 'Event update'}</span>{' '}
                  {describeAudience(b.audience, b.audienceEvent)}
                  {b.organizerName && ` · by ${b.organizerName}`}
                </p>
              </div>
              <span className={`es-appnote-status es-appnote-status--${s.tone}`}>{s.label}</span>
            </div>
            <p className="text-sm text-ink fx-break">{b.body}</p>
            {(b.status === 'sent' || reached) && (
              <dl className="es-appnote-results">
                <div><dt>Got it</dt><dd>{n(b.recipients)}</dd></div>
                <div><dt>Phones</dt><dd>{n(b.pushed)}</dd></div>
                <div><dt>Opened</dt><dd>{b.opened === null ? '—' : n(b.opened)}</dd></div>
                <div><dt>Open rate</dt><dd>{rate === null ? '—' : `${rate}%`}</dd></div>
              </dl>
            )}
            <p className="es-smsmeta">
              <span>{b.status === 'sent' ? `Sent ${fmtTime(b.sentAt)}` : b.status === 'scheduled' ? `For ${fmtTime(b.scheduledAt)}` : fmtTime(b.createdAt)}</span>
              <span>{describeAction(b.action, b.event?.title)}</span>
              {reached && b.kind === 'offer' && b.skipped > 0 && (
                <span title="Not opted in to news & offers, or already got one in the last day">{n(b.skipped)} skipped</span>
              )}
            </p>
            {b.error && <p className="text-sm text-danger">{b.error}</p>}
            {nobody && (
              <p className="text-sm text-muted">
                {b.kind === 'offer'
                  ? 'Nobody in this audience had turned on News & offers in the app (or each already got one that day), so it went to no phone and no inbox.'
                  : 'Nobody held a ticket for this event, or saved it, when it went out, so it went to no phone and no inbox.'}
              </p>
            )}
            {b.status === 'scheduled' && (
              <div><button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => onCancel(b)}>Cancel</button></div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
