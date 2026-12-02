'use client';

import { useEffect, useId, useState } from 'react';
import { get } from '../../utils/apiClient';
import { messageFor } from '../../utils/errors';
import NavIcon from '../shell/NavIcon';
import { FieldLabel } from '../forms/Field';

/**
 * Choose an event for an app notification: type part of its name, pick from
 * the list. An organizer sees only their own events; an admin any published
 * one (`${base}/events?q=`). Chosen, it shows as a line with "Change".
 */
export default function EventPicker({ base, label, value, onChange, optional = false, hint }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [state, setState] = useState({ items: [], loading: false, error: null });

  useEffect(() => {
    if (value) return undefined;
    let cancelled = false;
    const t = setTimeout(async () => {
      setState((s) => ({ ...s, loading: true }));
      try {
        const items = await get(`${base}/events?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store', noRedirect: true });
        if (!cancelled) setState({ items, loading: false, error: null });
      } catch (err) {
        if (!cancelled) setState({ items: [], loading: false, error: messageFor(err) });
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, base, value]);

  if (value) {
    return (
      <div className="fx-stack fx-stack--sm gap-1.5">
        <FieldLabel as="p" optional={optional}>{label}</FieldLabel>
        <div className="es-appnote-picked">
          <NavIcon name="calendar" size={18} />
          <span className="fx-min0 fx-break font-medium text-ink">{value.title}</span>
          <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => onChange(null)} aria-label={`Change event, ${value.title} chosen`}>Change</button>
        </div>
      </div>
    );
  }

  return (
    <div className="fx-stack fx-stack--sm gap-1.5">
      <FieldLabel htmlFor={id} optional={optional}>{label}</FieldLabel>
      <input id={id} type="search" className="es-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type part of the event’s name" autoComplete="off" />
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : (
        <ul className="es-appnote-results" aria-label="Events" aria-busy={state.loading}>
          {state.items.slice(0, 8).map((e) => (
            <li key={e.id}>
              <button type="button" className="es-appnote-result" onClick={() => onChange(e)}>
                <span className="fx-min0 fx-break font-medium text-ink">{e.title}</span>
                <span className="text-xs text-muted">
                  {e.startsAt ? new Date(e.startsAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''}{e.city ? ` · ${e.city}` : ''}
                </span>
              </button>
            </li>
          ))}
          {!state.loading && state.items.length === 0 && <li className="text-sm text-muted">No events match.</li>}
        </ul>
      )}
    </div>
  );
}
