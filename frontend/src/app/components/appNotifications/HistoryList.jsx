'use client';

import NavIcon from '../shell/NavIcon';
import { describeAction } from './ActionPicker';

/**
 * Sent and scheduled app notifications, with their results (2026-12-02):
 * how many people got it, on how many phones, how many opened it (tapped it
 * on the lock screen or in the inbox) and the open rate. An offer also says
 * how many were skipped — no yes to news & offers, or already sent one in the
 * last day. "Phones" leaves out pushes Apple or Google refused after Expo took
 * them (push receipts, 2026-12-03).
 *
 * 2026-12-05 (owner: "professional and amazing"): one row each — the kind's
 * icon, the words, who and when, then the figures with an open-rate bar.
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
  if (!items.length) {
    return (
      <div className="es-anh-empty">
        <span className="es-anh-empty__icon" aria-hidden="true"><NavIcon name="bell" size={28} /></span>
        <p className="font-medium text-ink">Nothing sent yet</p>
        <p className="text-sm text-muted">Your notifications show up here with who got them and how many opened them.</p>
      </div>
    );
  }
  return (
    <ul className="es-anh">
      {items.map((b) => {
        // Reached somebody: the results show, whatever happened after (a send
        // cut off part way is resumed; one that gave up still reached these).
        const reached = Number(b.recipients) > 0;
        // Went out to nobody (2026-12-05): never "Sent" — that read as lost in the app.
        const nobody = b.status === 'sent' && !reached;
        const s = b.status === 'failed' && reached ? { label: 'Partly sent', tone: 'warning' }
          : nobody ? { label: 'Reached nobody', tone: 'warning' }
            : STATUS[b.status] || STATUS.scheduled;
        const rate = reached && b.opened !== null && b.opened !== undefined ? Math.round((b.opened / b.recipients) * 100) : null;
        const when = b.status === 'sent' ? fmtTime(b.sentAt) : b.status === 'scheduled' ? `For ${fmtTime(b.scheduledAt)}` : fmtTime(b.createdAt);
        return (
          <li key={b.id} className="es-anh-row">
            <span className={`es-anh-row__icon es-anh-row__icon--${b.kind}`} aria-hidden="true">
              <NavIcon name={b.kind === 'offer' ? 'sparkle' : 'bell'} size={20} />
            </span>

            <div className="es-anh-row__main">
              <div className="es-anh-row__top">
                <p className="es-anh-row__title">{b.title}</p>
                <span className={`es-appnote-status es-appnote-status--${s.tone}`}>{s.label}</span>
              </div>
              <p className="es-anh-row__body">{b.body}</p>
              <p className="es-anh-row__meta">
                <span className={`es-appnote-kind es-appnote-kind--${b.kind}`}>{b.kind === 'offer' ? 'News & offers' : 'Event update'}</span>
                <span><NavIcon name="users" size={14} /> {describeAudience(b.audience, b.audienceEvent)}{b.organizerName && ` · by ${b.organizerName}`}</span>
                <span><NavIcon name="clock" size={14} /> {when}</span>
                <span><NavIcon name="pointer" size={14} /> {describeAction(b.action, b.event?.title)}</span>
              </p>
              {b.error && <p className="text-sm text-danger">{b.error}</p>}
              {nobody && (
                <p className="text-sm text-muted">
                  {b.kind === 'offer'
                    ? 'Nobody in this audience had turned on News & offers in the app (or each already got one that day), so it went to no phone and no inbox.'
                    : 'Nobody held a ticket for this event, or saved it, when it went out, so it went to no phone and no inbox.'}
                </p>
              )}
            </div>

            <div className="es-anh-row__side">
              {reached ? (
                <>
                  <dl className="es-anh-stats">
                    <div><dt>Got it</dt><dd>{n(b.recipients)}</dd></div>
                    <div><dt title="Delivered to a phone's lock screen">Phones</dt><dd>{n(b.pushed)}</dd></div>
                    <div><dt>Opened</dt><dd>{rate === null ? '—' : n(b.opened)}</dd></div>
                  </dl>
                  {rate !== null && (
                    <div className="es-anh-rate">
                      <span className="es-anh-rate__bar" aria-hidden="true"><span style={{ width: `${Math.min(100, rate)}%` }} /></span>
                      <span className="es-anh-rate__label">{`${rate}% opened`}</span>
                    </div>
                  )}
                  {b.kind === 'offer' && b.skipped > 0 && (
                    <p className="es-anh-skipped" title="Not opted in to news & offers, or already got one in the last day">{`${n(b.skipped)} skipped`}</p>
                  )}
                </>
              ) : b.status === 'scheduled' ? (
                <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={() => onCancel(b)}>Cancel</button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
