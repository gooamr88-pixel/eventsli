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
import Field, { SelectField, TextareaField } from '../forms/Field';
import EventPicker from './EventPicker';
import ActionPicker, { actionPayload, actionReady } from './ActionPicker';
import HistoryList from './HistoryList';
import { TEMPLATES, apply } from './templates';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * APP NOTIFICATIONS, WRITTEN BY HAND (owner, 2026-12-02: admin + organizer;
 * then "too basic" → results, test send, offers opt-in, templates and tap
 * actions, more audiences).
 *
 * One page, two scopes — `scope="admin"` (Admin › App notifications) and
 * `scope="organizer"` (Organizer › App notifications, their own people only,
 * three a day). The server enforces both (backend/services/appBroadcasts.js).
 *
 *   1. KIND. An event update reaches everyone an event's audience holds; news
 *      & offers reach only people who said yes in the app, once a day at most
 *      (Apple's rule for promotional push).
 *   2. WHO, counted before sending: "240 people · 180 get it · 150 on a phone".
 *   3. WORDS, from a template that fills in the event, or written fresh; seen
 *      as a lock screen shows them.
 *   4. TAP: the event, My Tickets, the organizer's page, a web link (admin),
 *      or the inbox.
 *   5. "Send me a test" to the sender's own phone; then send now or schedule.
 *   6. Results: got it, phones, opened, open rate.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const TITLE_MAX = 65;
const BODY_MAX = 240;

const AUDIENCES = {
  admin: [
    { type: 'event_holders', kinds: ['update', 'offer'], label: 'Ticket holders of an event', hint: 'People with paid tickets for one event.', event: true },
    { type: 'event_savers', kinds: ['update', 'offer'], label: 'People who saved an event', hint: 'People who hearted one event in the app.', event: true },
    { type: 'event_all', kinds: ['update', 'offer'], label: 'Ticket holders and savers', hint: 'Both, for one event. Each person gets it once.', event: true },
    { type: 'upcoming_holders', kinds: ['offer'], label: 'Everyone with upcoming tickets', hint: 'People holding tickets for any event that is still to come.' },
    { type: 'category', kinds: ['offer'], label: 'Ticket holders of a category', hint: 'People who bought for events in one category.', category: true },
    { type: 'city', kinds: ['offer'], label: 'Ticket holders in a city', hint: 'People who bought for events in one city.', city: true },
    { type: 'all_app', kinds: ['offer'], label: 'Everyone with the app', hint: 'Every person signed in to the app on a phone.' },
  ],
  organizer: [
    { type: 'event_holders', kinds: ['update', 'offer'], label: 'Ticket holders of one event', hint: 'People with paid tickets for one of your events.', event: true },
    { type: 'upcoming_holders', kinds: ['offer'], label: 'Your upcoming ticket holders', hint: 'People with tickets for any of your events still to come.' },
    { type: 'past_attendees', kinds: ['offer'], label: 'People who came before', hint: 'People who had tickets for your past events.' },
    { type: 'org_savers', kinds: ['offer'], label: 'People who saved your events', hint: 'People who hearted any of your events in the app.' },
    { type: 'my_buyers', kinds: ['offer'], label: 'Everyone who bought from you', hint: 'People with tickets for any of your events, past or upcoming.' },
  ],
};

const KINDS = [
  { kind: 'update', label: 'Event update', hint: 'News about one event for the people going to it: doors, times, entry, changes. Everyone in the audience gets it.' },
  { kind: 'offer', label: 'News & offers', hint: 'Promotions and new events. Only people who said yes to news & offers in the app get it, at most one a day each.' },
];

const EMPTY = {
  kind: 'update', type: null, event: null, city: '', category: '',
  // The inbox until an event is chosen for the audience, then that event —
  // unless the sender already chose what a tap does (`touched`).
  action: { type: 'inbox', event: null, pick: false, url: '', touched: false },
  title: '', body: '', when: 'now', at: '',
};

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function AppNotificationsConsole({ scope = 'admin' }) {
  const base = scope === 'admin' ? '/admin/app-notifications' : '/organizer/app-notifications';
  const history = useApi(base);
  const cats = useApi(scope === 'admin' ? '/public/event-categories' : null);
  const toast = useToast();
  const confirm = useConfirm();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [reach, setReach] = useState({ state: 'idle' });
  // The earliest "Send at" the picker offers: five minutes from when the page opened.
  const [minAtValue] = useState(() => {
    const at = new Date(Date.now() + 5 * 60_000);
    return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const set = (patch) => setF((cur) => ({ ...cur, ...patch }));

  const options = AUDIENCES[scope].filter((o) => o.kinds.includes(f.kind));
  const chosen = options.find((o) => o.type === f.type) || null;
  const audienceReady = Boolean(chosen && (!chosen.event || f.event) && (!chosen.city || f.city.trim()) && (!chosen.category || f.category));
  const audience = chosen ? {
    type: chosen.type,
    ...(chosen.event && f.event ? { eventId: f.event.id } : {}),
    ...(chosen.city ? { city: f.city.trim() } : {}),
    ...(chosen.category ? { category: f.category } : {}),
  } : null;
  const audienceKey = audienceReady ? JSON.stringify({ kind: f.kind, audience }) : '';
  const audienceEvent = chosen?.event ? f.event : null;
  // Templates fill in the audience's event, else the event a tap opens.
  const wordsEvent = audienceEvent || f.action.event || null;

  // Who it reaches, counted once the audience is complete (and again when it
  // or the kind changes). Every answer carries what it was counted for (`key`).
  useEffect(() => {
    if (!audienceKey) return undefined;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await post(`${base}/preview`, JSON.parse(audienceKey), { noRedirect: true });
        if (!cancelled) setReach({ state: 'done', key: audienceKey, ...r });
      } catch (err) {
        if (!cancelled) setReach({ state: 'error', key: audienceKey, message: messageFor(err) });
      }
    }, 450);
    return () => { cancelled = true; clearTimeout(t); };
  }, [audienceKey, base]);
  // A count for another audience is never shown or used (review, 2026-12-02).
  const reachNow = audienceKey && reach.key === audienceKey ? reach : { state: 'counting' };

  const limit = history.data?.limit;
  // Counted by when they go out (2026-12-03): full right now can still schedule one for later.
  const limitReached = Boolean(limit && (limit.canSendNow === undefined ? limit.used >= limit.perDay : !limit.canSendNow));
  const titleLeft = TITLE_MAX - f.title.length;
  const bodyLeft = BODY_MAX - f.body.length;
  const wordsReady = Boolean(f.title.trim() && f.body.trim() && titleLeft >= 0 && bodyLeft >= 0);
  const tapReady = actionReady(f.action, audienceEvent, scope);
  const gets = reachNow.state === 'done' ? reachNow.eligible : null;
  // Sent now to nobody is refused (2026-12-05): it used to go out as "Sent · 0".
  const nobodyNow = f.when === 'now' && gets === 0;
  const ready = audienceReady && wordsReady && tapReady && !nobodyNow && (f.when === 'now' ? !limitReached : Boolean(f.at));

  const payload = () => ({
    kind: f.kind, title: f.title.trim(), body: f.body.trim(), audience,
    action: actionPayload(f.action, audienceEvent, scope),
  });

  async function sendTest() {
    if (!wordsReady || !tapReady) return;
    setTesting(true);
    try {
      const r = await post(`${base}/test`, payload(), { noRedirect: true });
      toast.success(r.phones === 1 ? 'Sent to your phone. Check it now.' : `Sent to your ${r.phones} phones. Check them now.`);
    } catch (err) {
      toast.error(messageFor(err), { title: describeError(err).title });
    } finally {
      setTesting(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    const later = f.when === 'later' && f.at ? new Date(f.at) : null;
    const who = gets === null ? 'this audience' : `${gets.toLocaleString()} ${gets === 1 ? 'person' : 'people'}`;
    const ok = await confirm({
      title: later ? `Schedule for ${fmtTime(later.toISOString())}?` : `Send to ${who} now?`,
      body: <p>“{f.title.trim()}” goes to {who}. {later ? 'You can cancel it until then.' : 'It cannot be taken back once sent.'}</p>,
      confirmLabel: later ? 'Schedule' : 'Send now',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await post(base, { ...payload(), scheduledAt: later ? later.toISOString() : null }, { noRedirect: true });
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

  const tap = f.action.type === 'event' ? (f.action.pick ? f.action.event : f.action.event || audienceEvent) : null;

  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Messaging"
        title="App notifications"
        lede={scope === 'admin'
          ? 'Write a notification for people using the Eventsli app. It appears on their lock screen and in the app’s notifications.'
          : 'Send a notification to people holding tickets for, or saving, your events. It appears on their lock screen and in the Eventsli app.'}
      />

      {limit && (
        <Notice tone={limitReached ? 'warning' : 'info'}
          title={limitReached ? 'You can’t send another one right now.' : `${limit.used} of ${limit.perDay} sent in the last 24 hours.`}>
          <p>
            {`You can send up to ${limit.perDay} in any 24 hours, so people keep wanting them. `}
            {limit.upcoming ? `${limit.upcoming} more ${limit.upcoming === 1 ? 'is' : 'are'} scheduled for the next 24 hours. ` : ''}
            {limitReached ? 'You can still schedule one for later.' : ''}
          </p>
        </Notice>
      )}

      <Panel icon="send" title="New notification">
        <form onSubmit={submit} className="es-smsgrid">
          <fieldset disabled={busy} className="fx-stack">
            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">1. What kind</legend>
              <div className="es-appnote-choices es-appnote-choices--two">
                {KINDS.map((k) => (
                  <label key={k.kind} className={`es-appnote-choice${f.kind === k.kind ? ' is-on' : ''}`}>
                    <input type="radio" name="kind" value={k.kind} checked={f.kind === k.kind} className="es-appnote-radio"
                      onChange={() => set({ kind: k.kind, type: AUDIENCES[scope].find((o) => o.type === f.type)?.kinds.includes(k.kind) ? f.type : null })} />
                    <span className="fx-min0">
                      <span className="es-appnote-choice__label">{k.label}</span>
                      <span className="es-appnote-choice__hint">{k.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">2. Who gets it</legend>
              <div className="es-appnote-choices">
                {options.map((o) => (
                  <label key={o.type} className={`es-appnote-choice${f.type === o.type ? ' is-on' : ''}`}>
                    <input type="radio" name="audience" value={o.type} checked={f.type === o.type}
                      onChange={() => set({ type: o.type })} className="es-appnote-radio" />
                    <span className="fx-min0">
                      <span className="es-appnote-choice__label">{o.label}</span>
                      <span className="es-appnote-choice__hint">{o.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              {f.kind === 'update' && <p className="text-xs text-muted">Wider audiences are for news &amp; offers, which only reach people who said yes to them.</p>}
            </fieldset>

            {chosen?.event && (
              <EventPicker base={base} label="Which event" value={f.event}
                onChange={(event) => set({ event, action: f.action.touched ? f.action : { ...f.action, type: event ? 'event' : 'inbox' } })} />
            )}
            {chosen?.city && (
              <Field label="City" value={f.city} onChange={(e) => set({ city: e.target.value })} placeholder="e.g. Houston" maxLength={120} hint="The city as events list it." />
            )}
            {chosen?.category && (
              <SelectField label="Category" value={f.category} onChange={(e) => set({ category: e.target.value })}
                options={[['', 'Choose a category'], ...((cats.data?.labelled) || []).map((c) => [c.slug, c.label])]} />
            )}

            {audienceKey && (
              <p className="es-appnote-reach" role="status" aria-live="polite">
                <NavIcon name="users" size={18} />
                <span>
                  {reachNow.state === 'counting' && 'Counting…'}
                  {reachNow.state === 'error' && reachNow.message}
                  {reachNow.state === 'done' && (reachNow.people === 0 ? 'Nobody matches this yet, so nobody would get it.' : (
                    <>
                      {f.kind === 'offer'
                        ? `${reachNow.eligible.toLocaleString()} of ${reachNow.people.toLocaleString()} said yes to news & offers`
                        : `${reachNow.people.toLocaleString()} ${reachNow.people === 1 ? 'person' : 'people'}`}
                      {` · ${reachNow.withApp.toLocaleString()} on a phone now`}
                    </>
                  ))}
                </span>
              </p>
            )}
            {reachNow.state === 'done' && reachNow.eligible === 0 && (
              <Notice tone="warning" title="Nobody would get this right now.">
                <p>
                  {f.kind === 'offer' && reachNow.people > 0
                    ? 'News & offers only reach people who turned them on in the Eventsli app (Notifications › News & offers › Turn on), at most one a day each. Nobody in this audience has yet. '
                    : f.kind === 'offer'
                      ? 'Nobody is in this audience yet. '
                      : 'Nobody holds a paid ticket for this event, or saved it, yet. '}
                  Use “Send me a test” to see it on your own phone.
                </p>
              </Notice>
            )}

            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">3. The message</legend>
              <div className="es-appnote-pills" aria-label="Start from a template">
                {TEMPLATES[f.kind].map((t) => (
                  <button key={t.key} type="button" className="es-appnote-pill" onClick={() => set(apply(t, wordsEvent))}>
                    <NavIcon name="sparkle" size={14} /> {t.label}
                  </button>
                ))}
              </div>
              {!wordsEvent && <p className="text-xs text-muted">Choose an event first and templates fill in its name, day, time and venue.</p>}
              <Field label="Title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} required
                placeholder="e.g. Doors open at 8 PM tonight" hint={`${titleLeft} characters left. Short titles read best on a lock screen.`} />
              <TextareaField label="Message" rows={3} value={f.body} onChange={(e) => set({ body: e.target.value })} maxLength={BODY_MAX} required
                placeholder="e.g. Bring your ticket on your phone. Parking is free after 7." hint={`${bodyLeft} characters left.`} />
            </fieldset>

            <ActionPicker scope={scope} base={base} value={f.action} audienceEvent={audienceEvent} onChange={(action) => set({ action })} />

            <fieldset className="es-appnote-group">
              <legend className="text-sm font-medium text-ink">5. When</legend>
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
                {f.when === 'later' ? 'Schedule' : gets ? `Send to ${gets.toLocaleString()}` : 'Send'}
              </button>
              <button type="button" className="es-btn es-btn--secondary" onClick={sendTest} disabled={!wordsReady || !tapReady || testing}
                title="Sends it to your own phone first, exactly as people will get it">
                {testing ? 'Sending test…' : 'Send me a test'}
              </button>
              {(f.title || f.body || f.type) && <button type="button" className="es-btn es-btn--ghost" onClick={() => { setF(EMPTY); setReach({ state: 'idle' }); }}>Clear</button>}
            </div>
            <p className="text-xs text-muted">The test goes to your own phone, signed in to the Eventsli app with this account.</p>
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
              {tap ? `A tap opens “${tap.title}”.` : f.action.type === 'tickets' ? 'A tap opens My Tickets.' : f.action.type === 'organizer' ? 'A tap opens the organizer’s page.' : f.action.type === 'url' ? 'A tap opens the web link.' : 'A tap opens the app’s notifications.'}
              {' '}People without the app on a phone see it in the app’s notifications when they next open it.
            </p>
          </div>
        </form>
      </Panel>

      <Panel icon="list" title="Sent and scheduled">
        {history.error ? <ErrorNotice error={history.error} onRetry={history.reload} />
          : !history.data ? <Loading variant="list" rows={3} label="Loading notifications" />
            : <HistoryList items={history.data.items} onCancel={cancel} />}
      </Panel>
    </div>
  );
}
