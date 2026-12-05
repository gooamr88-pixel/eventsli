'use client';

import { useEffect, useId, useState } from 'react';
import { get } from '../../utils/apiClient';
import { messageFor } from '../../utils/errors';
import NavIcon from '../shell/NavIcon';
import { FieldLabel } from '../forms/Field';

/**
 * Choose an event for an app notification: type part of its name, pick from
 * the list. An organizer sees only their own events; an admin any published
 * one (`${base}/events?q=`).
 *
 * Redone 2026-12-05 (owner: "very terrible, make it professional with
 * pictures of the events"): it used to borrow the results grid's class and
 * fell into squeezed columns. Now each event is a row with its picture (or a
 * date tile), its name, day and time in the event's own zone, and where —
 * coming-up events first (soonest first), then past ones. Chosen, it shows as
 * a card with "Change".
 */

const STATUS = {
  draft: 'Draft',
  pending_review: 'In review',
  completed: 'Ended',
  cancelled: 'Cancelled',
  postponed: 'Postponed',
};

/** Parts of the event's date in its own time zone (an organizer's 9 PM, wherever the admin is). */
function when(e) {
  if (!e.startsAt) return null;
  const at = new Date(e.startsAt);
  if (Number.isNaN(at.getTime())) return null;
  const fmt = (opts) => {
    try { return at.toLocaleString('en-US', { ...opts, timeZone: e.timezone || undefined }); } catch { return at.toLocaleString('en-US', opts); }
  };
  return {
    month: fmt({ month: 'short' }).toUpperCase(),
    day: fmt({ day: 'numeric' }),
    line: `${fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${fmt({ hour: 'numeric', minute: '2-digit' })}`,
  };
}

const where = (e) => [e.venue, e.city].filter(Boolean).join(', ');

/** The event's picture, or a date tile in the brand's colours when it has none (or it fails to load). */
function Thumb({ event, size = 'md' }) {
  const [broken, setBroken] = useState(false);
  const d = when(event);
  if (event.coverUrl && !broken) {
    return (
      <span className={`es-evpk-thumb es-evpk-thumb--${size}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a 56px thumbnail from storage, as elsewhere in the dashboard */}
        <img src={event.coverUrl} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      </span>
    );
  }
  return (
    <span className={`es-evpk-thumb es-evpk-thumb--${size} es-evpk-thumb--date`} aria-hidden="true">
      {d ? (<><span className="es-evpk-thumb__month">{d.month}</span><span className="es-evpk-thumb__day">{d.day}</span></>) : <NavIcon name="calendar" size={20} />}
    </span>
  );
}

function Details({ event }) {
  const d = when(event);
  const place = where(event);
  const status = event.status && event.status !== 'published' ? STATUS[event.status] || event.status : null;
  return (
    <span className="es-evpk-info">
      <span className="es-evpk-title">
        <span className="es-evpk-name">{event.title}</span>
        {status && <span className={`es-evpk-status es-evpk-status--${event.status}`}>{status}</span>}
      </span>
      {d && <span className="es-evpk-meta"><NavIcon name="clock" size={14} />{d.line}</span>}
      {place && <span className="es-evpk-meta"><NavIcon name="pin" size={14} /><span className="fx-truncate">{place}</span></span>}
    </span>
  );
}

function Row({ event, onPick }) {
  const d = when(event);
  return (
    <li>
      <button type="button" className="es-evpk-row" onClick={() => onPick(event)}
        aria-label={`${event.title}${d ? `, ${d.line}` : ''}${where(event) ? `, ${where(event)}` : ''}`}>
        <Thumb event={event} />
        <Details event={event} />
        <span className="es-evpk-go" aria-hidden="true"><NavIcon name="chevronRight" size={18} /></span>
      </button>
    </li>
  );
}

export default function EventPicker({ base, label, value, onChange, optional = false, hint }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [state, setState] = useState({ upcoming: [], past: [], loading: true, error: null });

  useEffect(() => {
    if (value) return undefined;
    let cancelled = false;
    const t = setTimeout(async () => {
      setState((s) => ({ ...s, loading: true }));
      try {
        const items = await get(`${base}/events?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store', noRedirect: true });
        const now = Date.now();
        const at = (e) => new Date(e.startsAt || 0).getTime();
        // Coming up: soonest first. Past: most recent first.
        const upcoming = (items || []).filter((e) => at(e) >= now).sort((a, b) => at(a) - at(b));
        const past = (items || []).filter((e) => at(e) < now).sort((a, b) => at(b) - at(a));
        if (!cancelled) setState({ upcoming, past, loading: false, error: null });
      } catch (err) {
        if (!cancelled) setState({ upcoming: [], past: [], loading: false, error: messageFor(err) });
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, base, value]);

  if (value) {
    return (
      <div className="fx-stack fx-stack--sm gap-1.5">
        <FieldLabel as="p" optional={optional}>{label}</FieldLabel>
        <div className="es-evpk-picked">
          <Thumb event={value} size="lg" />
          <Details event={value} />
          <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={() => onChange(null)} aria-label={`Change event, ${value.title} chosen`}>Change</button>
        </div>
      </div>
    );
  }

  const none = !state.loading && !state.upcoming.length && !state.past.length;
  return (
    <div className="fx-stack fx-stack--sm gap-1.5">
      <FieldLabel htmlFor={id} optional={optional}>{label}</FieldLabel>
      <div className="es-evpk-search">
        <NavIcon name="search" size={18} />
        <input id={id} type="search" className="es-input" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search events by name" autoComplete="off" />
      </div>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : (
        <div className="es-evpk-panel" aria-busy={state.loading} aria-live="polite">
          {state.loading && !state.upcoming.length && !state.past.length ? (
            <ul className="es-evpk-list" aria-label="Loading events">
              {[0, 1, 2].map((i) => (
                <li key={i} className="es-evpk-row es-evpk-row--ghost">
                  <span className="es-evpk-thumb es-evpk-thumb--md es-skeleton" />
                  <span className="es-evpk-info"><span className="es-skeleton es-skeleton--text" style={{ width: '60%' }} /><span className="es-skeleton es-skeleton--line" style={{ width: '40%' }} /></span>
                </li>
              ))}
            </ul>
          ) : none ? (
            <div className="es-evpk-empty">
              <NavIcon name="calendar" size={22} />
              <p>{q.trim() ? <>No events match “{q.trim()}”.</> : 'No events yet.'}</p>
            </div>
          ) : (
            <>
              {state.upcoming.length > 0 && (
                <section aria-label="Coming up">
                  <p className="es-evpk-group">Coming up <span>{state.upcoming.length}</span></p>
                  <ul className="es-evpk-list">{state.upcoming.map((e) => <Row key={e.id} event={e} onPick={onChange} />)}</ul>
                </section>
              )}
              {state.past.length > 0 && (
                <section aria-label="Past">
                  <p className="es-evpk-group">Past <span>{state.past.length}</span></p>
                  <ul className="es-evpk-list">{state.past.map((e) => <Row key={e.id} event={e} onPick={onChange} />)}</ul>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
