'use client';

import { useEffect, useState } from 'react';
import { post } from '../../utils/apiClient';
import { describeError, messageFor } from '../../utils/errors';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/Confirm';
import { PageHeader, Panel } from '../ui/Page';
import NavIcon from '../shell/NavIcon';
import { Loading, ErrorNotice, Notice } from '../Feedback';
import Field, { TextareaField } from '../forms/Field';
import EventPicker from './EventPicker';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * APP NOTIFICATIONS, WRITTEN BY HAND (owner, 2026-12-02: admin + organizer).
 *
 * One page, two scopes. `scope="admin"` (Admin › App notifications) can reach
 * every app user, an event's ticket holders or savers, or a city's ticket
 * holders. `scope="organizer"` (Organizer › App notifications) reaches only
 * people holding tickets for that organizer's own events, three a day — the
 * server enforces both (backend/services/appBroadcasts.js).
 *
 * Before sending, the page counts who it reaches ("240 people · 180 have the
 * app") and shows it as it will look on a lock screen. A notification lands
 * in each person's app inbox and, on phones with the app, on the lock screen;
 * tapping it opens the event it is about, or the inbox.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const TITLE_MAX = 65;
const BODY_MAX = 240;

const AUDIENCES = {
  admin: [
    { type: 'all_app', label: 'Everyone with the app', hint: 'Every person signed in to the Eventsli app on a phone.' },
    { type: 'event_holders', label: 'Ticket holders of an event', hint: 'People with paid tickets for one event.', event: true },
    { type: 'event_savers', label: 'People who saved an event', hint: 'People who hearted one event in the app.', event: true },
    { type: 'event_all', label: 'Ticket holders and savers', hint: 'Both of the above, for one event. Each person gets it once.', event: true },
    { type: 'city', label: 'Ticket holders in a city', hint: 'People with tickets for any event in one city.', city: true },
  ],
  organizer: [
    { type: 'event_holders', label: 'Ticket holders of one event', hint: 'People with paid tickets for one of your events.', event: true },
    { type: 'my_buyers', label: 'Everyone who bought from you', hint: 'People with tickets for any of your events.' },
  ],
};

const STATUS = {
  scheduled: { label: 'Scheduled', tone: 'info' },
  sending: { label: 'Sending…', tone: 'info' },
  sent: { label: 'Sent', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
};

const EMPTY = { type: null, event: null, city: '', tapEvent: null, title: '', body: '', when: 'now', at: '' };

function describeAudience(a, eventTitle) {
  switch (a?.type) {
    case 'all_app': return 'Everyone with the app';
    case 'event_holders': return `Ticket holders of ${eventTitle || 'an event'}`;
    case 'event_savers': return `People who saved ${eventTitle || 'an event'}`;
    case 'event_all': return `Ticket holders and savers of ${eventTitle || 'an event'}`;
    case 'city': return `Ticket holders in ${a.city}`;
    case 'my_buyers': return 'Everyone who bought from you';
    default: return 'Unknown audience';
  }
}

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function AppNotificationsConsole({ scope = 'admin' }) {
  const base = scope === 'admin' ? '/admin/app-notifications' : '/organizer/app-notifications';
  const history = useApi(base);
  const toast = useToast();
  const confirm = useConfirm();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [reach, setReach] = useState({ state: 'idle' });
  // The earliest "Send at" the picker offers: five minutes from when the page opened.
  const [minAtValue] = useState(() => {
    const at = new Date(Date.now() + 5 * 60_000);
    return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const set = (patch) => setF((cur) => ({ ...cur, ...patch }));

  const options = AUDIENCES[scope];
  const chosen = options.find((o) => o.type === f.type) || null;
  const audienceReady = Boolean(chosen && (!chosen.event || f.event) && (!chosen.city || f.city.trim()));
  const audience = chosen ? { type: chosen.type, ...(chosen.event && f.event ? { eventId: f.event.id } : {}), ...(chosen.city ? { city: f.city.trim() } : {}) } : null;
  const audienceKey = audienceReady ? JSON.stringify(audience) : '';
  const tap = chosen?.event ? f.event : f.tapEvent;

  // Who it reaches, counted once the audience is complete (and again when it changes).
  // Every answer carries the audience it was counted for (`key`).
  useEffect(() => {
    if (!audienceKey) return undefined;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await post(`${base}/preview`, { audience: JSON.parse(audienceKey) }, { noRedirect: true });
        if (!cancelled) setReach({ state: 'done', key: audienceKey, ...r });
      } catch (err) {
        if (!cancelled) setReach({ state: 'error', key: audienceKey, message: messageFor(err) });
      }
    }, 450);
    return () => { cancelled = true; clearTimeout(t); };
  }, [audienceKey, base]);
  // A count for another audience is never shown or used: until this one's
  // answer arrives it reads "Counting…", and the confirm says "this audience"
  // (review, 2026-12-02 — it used to show the previous audience's number).
  const reachNow = audienceKey && reach.key === audienceKey ? reach : { state: 'counting' };

  const limit = history.data?.limit;
  const limitReached = Boolean(limit && limit.used >= limit.perDay);
  const titleLeft = TITLE_MAX - f.title.length;
  const bodyLeft = BODY_MAX - f.body.length;
  const ready = audienceReady && f.title.trim() && f.body.trim() && titleLeft >= 0 && bodyLeft >= 0
    && (f.when === 'now' || f.at) && !limitReached;
  const people = reachNow.state === 'done' ? reachNow.people : null;

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    const later = f.when === 'later' && f.at ? new Date(f.at) : null;
    const who = people === null ? 'this audience' : `${people.toLocaleString()} ${people === 1 ? 'person' : 'people'}`;
    const ok = await confirm({
      title: later ? `Schedule for ${fmtTime(later.toISOString())}?` : `Send to ${who} now?`,
      body: <p>“{f.title.trim()}” goes to {who}. {later ? 'You can cancel it until then.' : 'It cannot be taken back once sent.'}</p>,
      confirmLabel: later ? 'Schedule' : 'Send now',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await post(base, {
        title: f.title.trim(), body: f.body.trim(), audience, eventId: tap?.id || null,
        scheduledAt: later ? later.toISOString() : null,
      }, { noRedirect: true });
      toast.success(later ? 'Scheduled.' : 'Sending now. It reaches phones within a minute.');
      setF(EMPTY);
      setReach({ state: 'idle' });
      history.reload();
      if (!later) setTimeout(() => history.reload(), 4000);
    } catch (err) {
      toast.error(messageFor(err), { title: describeError(err).title });
    } finally {
      setBusy(false);
    }
  }

  async function cancel(b) {
    const ok = await confirm({ title: `Cancel “${b.title}”?`, body: <p>It will not be sent.</p>, confirmLabel: 'Cancel it', tone: 'danger' });
    if (!ok) return;
    try {
      await post(`${base}/${b.id}/cancel`, {}, { noRedirect: true });
      toast.success('Cancelled.');
      history.reload();
    } catch (err) {
      toast.error(messageFor(err), { title: describeError(err).title });
    }
  }

  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Messaging"
        title="App notifications"
        lede={scope === 'admin'
          ? 'Write a notification and send it to people using the Eventsli app. It appears on their lock screen and in the app’s inbox.'
          : 'Send a notification to people holding tickets for your events. It appears on their lock screen and in the Eventsli app’s inbox.'}
      />

      {limit && (
        <Notice tone={limitReached ? 'warning' : 'info'} title={limitReached ? 'You have sent today’s notifications.' : `${limit.used} of ${limit.perDay} sent in the last 24 hours.`}>
          <p>{limitReached ? `You can send ${limit.perDay} a day, so people keep wanting them. Try again tomorrow.` : `You can send up to ${limit.perDay} a day, so people keep wanting them.`}</p>
        </Notice>
      )}

      <Panel icon="send" title="New notification">
        <form onSubmit={submit} className="es-smsgrid">
          <fieldset disabled={busy || limitReached} className="fx-stack">
            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">Who gets it</legend>
              <div className="es-appnote-choices">
                {options.map((o) => (
                  <label key={o.type} className={`es-appnote-choice${f.type === o.type ? ' is-on' : ''}`}>
                    <input type="radio" name="audience" value={o.type} checked={f.type === o.type}
                      onChange={() => set({ type: o.type, event: null, city: '' })} className="es-appnote-radio" />
                    <span className="fx-min0">
                      <span className="es-appnote-choice__label">{o.label}</span>
                      <span className="es-appnote-choice__hint">{o.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {chosen?.event && (
              <EventPicker base={base} label="Which event" value={f.event} onChange={(event) => set({ event })} />
            )}
            {chosen?.city && (
              <Field label="City" value={f.city} onChange={(e) => set({ city: e.target.value })} placeholder="e.g. Houston" maxLength={120}
                hint="The city as events list it." />
            )}

            {audienceKey && (
              <p className="es-appnote-reach" role="status" aria-live="polite">
                <NavIcon name="users" size={18} />
                {reachNow.state === 'counting' && 'Counting…'}
                {reachNow.state === 'error' && reachNow.message}
                {reachNow.state === 'done' && (reachNow.people === 0
                  ? 'Nobody matches this yet.'
                  : `${reachNow.people.toLocaleString()} ${reachNow.people === 1 ? 'person' : 'people'} · ${reachNow.withApp.toLocaleString()} with the app on their phone`)}
              </p>
            )}

            <Field label="Title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} required
              placeholder="e.g. Doors open at 8 PM tonight" hint={`${titleLeft} characters left. Short titles read best on a lock screen.`} />
            <TextareaField label="Message" rows={3} value={f.body} onChange={(e) => set({ body: e.target.value })} maxLength={BODY_MAX} required
              placeholder="e.g. Bring your ticket on your phone. Parking is free after 7." hint={`${bodyLeft} characters left.`} />

            {!chosen?.event && (
              <EventPicker base={base} label="Open an event when tapped" optional value={f.tapEvent} onChange={(tapEvent) => set({ tapEvent })}
                hint="Without one, a tap opens the app’s notifications." />
            )}

            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">When</legend>
              <div className="fx-row gap-4">
                <label className="es-appnote-inline"><input type="radio" name="when" checked={f.when === 'now'} onChange={() => set({ when: 'now' })} /> Send now</label>
                <label className="es-appnote-inline"><input type="radio" name="when" checked={f.when === 'later'} onChange={() => set({ when: 'later' })} /> Schedule</label>
              </div>
              {f.when === 'later' && (
                <Field label="Send at" type="datetime-local" value={f.at} min={minAtValue} onChange={(e) => set({ at: e.target.value })} required
                  hint="Your own time. Up to 30 days ahead." />
              )}
            </fieldset>

            <div className="fx-row gap-2">
              <button type="submit" className="es-btn es-btn--primary" disabled={!ready || busy}>
                <NavIcon name="send" size={18} />
                {f.when === 'later' ? 'Schedule' : people ? `Send to ${people.toLocaleString()}` : 'Send'}
              </button>
              {(f.title || f.body || f.type) && <button type="button" className="es-btn es-btn--ghost" onClick={() => { setF(EMPTY); setReach({ state: 'idle' }); }}>Clear</button>}
            </div>
          </fieldset>

          <div className="fx-stack fx-stack--sm">
            <p className="text-sm font-medium text-ink">On a lock screen</p>
            <div className="es-appnote-phone" aria-label="Preview">
              <div className="es-appnote-push">
                <span className="es-appnote-push__icon" aria-hidden="true">E</span>
                <div className="fx-min0">
                  <p className="es-appnote-push__app">EVENTSLI <span>now</span></p>
                  <p className="es-appnote-push__title">{f.title.trim() || 'Your title'}</p>
                  <p className="es-appnote-push__body">{f.body.trim() || 'Your message appears here.'}</p>
                </div>
              </div>
            </div>
            <p className="text-xs text-muted">
              {tap ? `A tap opens “${tap.title}”.` : 'A tap opens the app’s notifications.'} People without the app on a phone see it in the app’s inbox when they next open it.
            </p>
          </div>
        </form>
      </Panel>

      <Panel icon="list" title="Sent and scheduled">
        {history.error ? <ErrorNotice error={history.error} onRetry={history.reload} />
          : !history.data ? <Loading variant="list" rows={3} label="Loading notifications" />
            : history.data.items.length === 0 ? <p className="text-sm text-muted">Nothing sent yet.</p> : (
              <ul className="fx-stack fx-stack--sm">
                {history.data.items.map((b) => {
                  const s = STATUS[b.status] || STATUS.scheduled;
                  return (
                    <li key={b.id} className="es-card fx-stack fx-stack--sm p-4">
                      <div className="fx-row fx-row--between items-start gap-2">
                        <div className="fx-min0">
                          <p className="font-medium text-ink fx-break">{b.title}</p>
                          <p className="text-sm text-muted">
                            {describeAudience(b.audience, b.audienceEvent)}
                            {b.organizerName && ` · by ${b.organizerName}`}
                          </p>
                        </div>
                        <span className={`es-appnote-status es-appnote-status--${s.tone}`}>{s.label}</span>
                      </div>
                      <p className="text-sm text-ink fx-break">{b.body}</p>
                      <p className="es-smsmeta">
                        <span>{b.status === 'sent' ? `Sent ${fmtTime(b.sentAt)}` : b.status === 'scheduled' ? `For ${fmtTime(b.scheduledAt)}` : fmtTime(b.createdAt)}</span>
                        {b.status === 'sent' && <span>{(b.recipients ?? 0).toLocaleString()} reached</span>}
                        {b.status === 'sent' && <span>{(b.pushed ?? 0).toLocaleString()} phones</span>}
                        {b.event && <span>Opens {b.event.title}</span>}
                      </p>
                      {b.error && <p className="text-sm text-danger">{b.error}</p>}
                      {b.status === 'scheduled' && (
                        <div><button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => cancel(b)}>Cancel</button></div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
      </Panel>
    </div>
  );
}

export { describeAudience };
