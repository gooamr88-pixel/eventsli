'use client';

import { useEffect, useState } from 'react';
import { post } from '../../utils/apiClient';
import { describeError, messageFor } from '../../utils/errors';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/Confirm';
import { PageHeader, Panel } from '../ui/Page';
import { Kpi, KpiRow } from '../ui/Kpi';
import NavIcon from '../shell/NavIcon';
import { Loading, ErrorNotice, Notice } from '../Feedback';
import Field, { SelectField, TextareaField } from '../forms/Field';
import EventPicker from './EventPicker';
import ActionPicker, { actionPayload, actionReady } from './ActionPicker';
import HistoryList from './HistoryList';
import PhonePreview from './PhonePreview';
import { TEMPLATES, apply } from './templates';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * APP NOTIFICATIONS, WRITTEN BY HAND (owner, 2026-12-02: admin + organizer;
 * then "too basic" → results, test send, offers opt-in, templates and tap
 * actions, more audiences; 2026-12-05 "very complex" → fewer steps, then
 * "make it professional and amazing" → this composer).
 *
 * One page, two scopes — `scope="admin"` (Admin › App notifications) and
 * `scope="organizer"` (Organizer › App notifications, their own people only,
 * three a day). The server enforces both (backend/services/appBroadcasts.js).
 *
 *   Figures: sent, people reached and open rate over 30 days, and what is left
 *   today (organizer) or scheduled (admin).
 *   Composer, three steps down a rail:
 *     1. AUDIENCE as tiles. An audience for one event can be an event update
 *        (everyone in it) or news & offers; every wider audience is news &
 *        offers, which reach only people who said yes in the app, once a day
 *        at most (Apple's rule for promotional push). Counted before sending.
 *     2. MESSAGE from a template that fills in the event, or written fresh.
 *     3. DELIVERY, folded: what a tap opens (the event, else the inbox) and
 *        when it goes out (now, unless scheduled).
 *   Beside it: the lock screen as it will look, the summary, and the buttons.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const TITLE_MAX = 65;
const BODY_MAX = 240;
const DAY_MS = 86_400_000;

const AUDIENCES = {
  admin: [
    { type: 'event_holders', icon: 'ticket', kinds: ['update', 'offer'], label: 'Ticket holders', hint: 'People with paid tickets for one event.', event: true },
    { type: 'event_savers', icon: 'heart', kinds: ['update', 'offer'], label: 'People who saved it', hint: 'People who hearted one event in the app.', event: true },
    { type: 'event_all', icon: 'users', kinds: ['update', 'offer'], label: 'Holders and savers', hint: 'Both, for one event. Each person gets it once.', event: true },
    { type: 'upcoming_holders', icon: 'calendar', kinds: ['offer'], label: 'Upcoming ticket holders', hint: 'People holding tickets for any event still to come.' },
    { type: 'category', icon: 'tag', kinds: ['offer'], label: 'By category', hint: 'People who bought for events in one category.', category: true },
    { type: 'city', icon: 'pin', kinds: ['offer'], label: 'By city', hint: 'People who bought for events in one city.', city: true },
    { type: 'all_app', icon: 'phone', kinds: ['offer'], label: 'Everyone with the app', hint: 'Every person signed in to the app on a phone.' },
  ],
  organizer: [
    { type: 'event_holders', icon: 'ticket', kinds: ['update', 'offer'], label: 'Ticket holders of one event', hint: 'People with paid tickets for one of your events.', event: true },
    { type: 'upcoming_holders', icon: 'calendar', kinds: ['offer'], label: 'Upcoming ticket holders', hint: 'People with tickets for any of your events still to come.' },
    { type: 'past_attendees', icon: 'clock', kinds: ['offer'], label: 'People who came before', hint: 'People who had tickets for your past events.' },
    { type: 'org_savers', icon: 'heart', kinds: ['offer'], label: 'People who saved your events', hint: 'People who hearted any of your events in the app.' },
    { type: 'my_buyers', icon: 'users', kinds: ['offer'], label: 'Everyone who bought from you', hint: 'People with tickets for any of your events, past or upcoming.' },
  ],
};

const OFFER_RULE = 'Only people who turned on News & offers in the app get it, at most one a day each.';

const EMPTY = {
  type: null, promo: false, event: null, city: '', category: '',
  // The inbox until an event is chosen for the audience, then that event —
  // unless the sender already chose what a tap does (`touched`).
  action: { type: 'inbox', event: null, pick: false, url: '', touched: false },
  title: '', body: '', when: 'now', at: '',
};

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const n = (v) => Number(v || 0).toLocaleString();

/** The figures over the last 30 days, from the list the page already has. */
function figures(items, now = Date.now()) {
  const recent = items.filter((b) => Number(b.recipients) > 0 && b.sentAt && now - new Date(b.sentAt).getTime() <= 30 * DAY_MS);
  const reached = recent.reduce((s, b) => s + Number(b.recipients || 0), 0);
  const tracked = recent.filter((b) => b.opened !== null && b.opened !== undefined);
  const trackedReached = tracked.reduce((s, b) => s + Number(b.recipients || 0), 0);
  const opened = tracked.reduce((s, b) => s + Number(b.opened || 0), 0);
  return {
    sent: recent.length,
    reached,
    rate: trackedReached ? Math.round((opened / trackedReached) * 100) : null,
    scheduled: items.filter((b) => b.status === 'scheduled').length,
  };
}

/** One step down the composer's rail: its number (a tick once done), title and what it holds. */
function Step({ n: num, title, aside, done, last = false, children }) {
  return (
    <section className={`es-anc-step${done ? ' is-done' : ''}${last ? ' is-last' : ''}`} aria-label={title}>
      <span className="es-anc-step__num" aria-hidden="true">{done ? <NavIcon name="tick" size={16} /> : num}</span>
      <div className="es-anc-step__main">
        <div className="es-anc-step__head">
          <h3 className="es-anc-step__title">{title}</h3>
          {aside}
        </div>
        {children}
      </div>
    </section>
  );
}

export default function AppNotificationsConsole({ scope = 'admin' }) {
  const base = scope === 'admin' ? '/admin/app-notifications' : '/organizer/app-notifications';
  const history = useApi(base);
  const cats = useApi(scope === 'admin' ? '/public/event-categories' : null);
  const toast = useToast();
  const confirm = useConfirm();
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [more, setMore] = useState(false);
  const [reach, setReach] = useState({ state: 'idle' });
  // The earliest "Send at" the picker offers: five minutes from when the page opened.
  const [minAtValue] = useState(() => {
    const at = new Date(Date.now() + 5 * 60_000);
    return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const set = (patch) => setF((cur) => ({ ...cur, ...patch }));

  const all = AUDIENCES[scope];
  const chosen = all.find((o) => o.type === f.type) || null;
  const canUpdate = Boolean(chosen?.kinds.includes('update'));
  const kind = chosen && (!canUpdate || f.promo) ? 'offer' : 'update';
  const audienceReady = Boolean(chosen && (!chosen.event || f.event) && (!chosen.city || f.city.trim()) && (!chosen.category || f.category));
  const audience = chosen ? {
    type: chosen.type,
    ...(chosen.event && f.event ? { eventId: f.event.id } : {}),
    ...(chosen.city ? { city: f.city.trim() } : {}),
    ...(chosen.category ? { category: f.category } : {}),
  } : null;
  const audienceKey = audienceReady ? JSON.stringify({ kind, audience }) : '';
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
  const wordsReady = Boolean(f.title.trim() && f.body.trim() && f.title.length <= TITLE_MAX && f.body.length <= BODY_MAX);
  const tapReady = actionReady(f.action, audienceEvent, scope);
  const gets = reachNow.state === 'done' ? reachNow.eligible : null;
  // Sent now to nobody is refused (2026-12-05): it used to go out as "Sent · 0".
  const nobodyNow = f.when === 'now' && gets === 0;
  const whenReady = f.when === 'now' ? !limitReached : Boolean(f.at);
  const ready = audienceReady && wordsReady && tapReady && !nobodyNow && whenReady;

  const payload = () => ({
    kind, title: f.title.trim(), body: f.body.trim(), audience,
    action: actionPayload(f.action, audienceEvent, scope),
  });

  /** A new audience: a tap follows its event unless the sender chose what a tap does. */
  function chooseAudience(type) {
    const next = all.find((o) => o.type === type) || null;
    const action = f.action.touched ? f.action
      : { ...f.action, type: next?.event && f.event ? 'event' : 'inbox' };
    set({ type: next ? type : null, action });
  }

  function reset() {
    setF(EMPTY);
    setReach({ state: 'idle' });
    setMore(false);
  }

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
      reset();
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
  const tapText = tap ? `Opens “${tap.title}”`
    : f.action.type === 'event' ? 'Opens an event'
      : f.action.type === 'tickets' ? 'Opens My Tickets'
        : f.action.type === 'organizer' ? 'Opens the organizer’s page'
          : f.action.type === 'url' ? 'Opens a web link'
            : 'Opens the app’s notifications';
  const whenText = f.when === 'later' ? (f.at ? fmtTime(new Date(f.at).toISOString()) : 'Scheduled, pick a time') : 'Right away';
  const deliveryOpen = more || !tapReady;

  const nobodyWhy = kind === 'offer' && reachNow.people > 0
    ? 'Nobody here has turned on News & offers in the app yet.'
    : kind === 'offer' ? 'Nobody matches this yet.'
      : 'Nobody has a ticket for this event, or saved it, yet.';

  const fig = history.data ? figures(history.data.items || []) : null;
  const left = limit ? Math.max(0, limit.perDay - limit.used) : null;

  const audienceName = chosen
    ? `${chosen.label}${chosen.event && f.event ? ` · ${f.event.title}` : ''}${chosen.city && f.city.trim() ? ` · ${f.city.trim()}` : ''}`
    : 'Not chosen yet';
  const reachText = !audienceKey ? '—'
    : reachNow.state === 'counting' ? 'Counting…'
      : reachNow.state === 'error' ? 'Could not count'
        : `${n(reachNow.eligible)} ${reachNow.eligible === 1 ? 'person' : 'people'}`;

  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Messaging"
        icon="bell"
        title="App notifications"
        lede={scope === 'admin'
          ? 'Reach people on their phones through the Eventsli app, on the lock screen and in the app.'
          : 'Reach the people coming to your events, right on their phones.'}
      />

      {fig && (
        <KpiRow label="Notifications in the last 30 days" tiles>
          <Kpi icon="send" label="Sent" sub="Last 30 days" value={n(fig.sent)} />
          <Kpi icon="users" label="People reached" sub="Last 30 days" value={n(fig.reached)} />
          <Kpi icon="chart" label="Open rate" sub="Last 30 days" value={fig.rate === null ? '—' : `${fig.rate}%`} />
          {limit
            ? <Kpi icon="clock" label="Left today" sub="Any 24 hours" value={`${left} of ${limit.perDay}`} tone={left === 0 ? 'danger' : undefined} />
            : <Kpi icon="calendar" label="Scheduled" sub="Waiting to go out" value={n(fig.scheduled)} />}
        </KpiRow>
      )}

      <form onSubmit={submit} className="es-anc">
        <div className="es-card es-anc-compose">
          <div className="es-anc-compose__head">
            <h2 className="es-panel-head__title">New notification</h2>
            {(f.title || f.body || f.type) && (
              <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={reset}>
                <NavIcon name="refresh" size={16} /> Start over
              </button>
            )}
          </div>

          <fieldset disabled={busy} className="es-anc-steps">
            <Step n={1} title="Audience" done={audienceReady}>
              <div className="es-anc-aud" role="radiogroup" aria-label="Who gets it">
                {all.map((o) => {
                  const on = f.type === o.type;
                  return (
                    <label key={o.type} className={`es-anc-tile${on ? ' is-on' : ''}`}>
                      <input type="radio" name="audience" value={o.type} checked={on} onChange={() => chooseAudience(o.type)} className="sr-only" />
                      <span className="es-anc-tile__icon" aria-hidden="true"><NavIcon name={o.icon} size={20} /></span>
                      <span className="es-anc-tile__label">{o.label}</span>
                      {o.event && <span className="es-anc-tile__tag">One event</span>}
                      <span className="es-anc-tile__check" aria-hidden="true"><NavIcon name="tick" size={12} /></span>
                    </label>
                  );
                })}
              </div>
              {chosen && <p className="es-anc-note">{chosen.hint}</p>}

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

              {canUpdate && (
                <div className="es-seg es-seg--fill es-anc-kind" role="group" aria-label="What it is">
                  <button type="button" aria-pressed={!f.promo} onClick={() => set({ promo: false })}>
                    Event update<small>Doors, times, changes. Everyone gets it.</small>
                  </button>
                  <button type="button" aria-pressed={f.promo} onClick={() => set({ promo: true })}>
                    Promotion<small>Only people who said yes to offers.</small>
                  </button>
                </div>
              )}
              {chosen && kind === 'offer' && (
                <p className="es-anc-rule"><NavIcon name="info" size={16} /> {OFFER_RULE}</p>
              )}

              {audienceKey && (
                <p className={`es-anc-reach${gets === 0 ? ' is-warn' : ''}`} role="status" aria-live="polite">
                  <span className="es-anc-reach__icon" aria-hidden="true"><NavIcon name={gets === 0 ? 'alert' : 'users'} size={18} /></span>
                  <span className="fx-min0">
                    {reachNow.state === 'counting' && <span className="es-anc-reach__big">Counting…</span>}
                    {reachNow.state === 'error' && reachNow.message}
                    {reachNow.state === 'done' && (reachNow.eligible === 0 ? (
                      <><span className="es-anc-reach__big">Nobody would get this</span><span className="es-anc-reach__sub">{nobodyWhy}</span></>
                    ) : (
                      <>
                        <span className="es-anc-reach__big">{`${n(reachNow.eligible)} ${reachNow.eligible === 1 ? 'person gets' : 'people get'} it`}</span>
                        <span className="es-anc-reach__sub">
                          {kind === 'offer' ? `${n(reachNow.eligible)} of ${n(reachNow.people)} said yes to news & offers · ` : ''}
                          {`${n(reachNow.withApp)} on a phone now`}
                        </span>
                      </>
                    ))}
                  </span>
                </p>
              )}
            </Step>

            <Step n={2} title="Message" done={wordsReady}>
              <div className="es-anc-templates">
                <span className="es-anc-templates__label">Start from</span>
                {TEMPLATES[kind].map((t) => (
                  <button key={t.key} type="button" className="es-anc-chip" onClick={() => set(apply(t, wordsEvent))}>
                    <NavIcon name="sparkle" size={14} /> {t.label}
                  </button>
                ))}
              </div>
              <Field label="Title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} required
                placeholder="e.g. Doors open at 8 PM tonight" hint={`${TITLE_MAX - f.title.length} characters left`} />
              <TextareaField label="Message" rows={3} value={f.body} onChange={(e) => set({ body: e.target.value })} maxLength={BODY_MAX} required
                placeholder="e.g. Bring your ticket on your phone. Parking is free after 7." />
            </Step>

            <Step n={3} title="Delivery" done={tapReady && whenReady && Boolean(chosen)} last
              aside={!deliveryOpen && (
                <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => setMore(true)} aria-expanded="false">
                  <NavIcon name="pencil" size={14} /> Change
                </button>
              )}>
              {!deliveryOpen ? (
                <div className="es-anc-delivery">
                  <span><NavIcon name="pointer" size={16} /> {tapText}</span>
                  <span><NavIcon name="clock" size={16} /> {whenText}</span>
                </div>
              ) : (
                <div className="fx-stack">
                  <ActionPicker scope={scope} base={base} value={f.action} audienceEvent={audienceEvent} onChange={(action) => set({ action })} />
                  <fieldset className="es-appnote-group">
                    <legend className="text-sm font-medium text-ink">When it goes out</legend>
                    <div className="es-seg es-seg--fill es-anc-when" role="group" aria-label="When it goes out">
                      <button type="button" aria-pressed={f.when === 'now'} onClick={() => set({ when: 'now' })}>Right away</button>
                      <button type="button" aria-pressed={f.when === 'later'} onClick={() => set({ when: 'later' })}>Schedule</button>
                    </div>
                    {f.when === 'later' && (
                      <Field label="Send at" type="datetime-local" value={f.at} min={minAtValue} onChange={(e) => set({ at: e.target.value })} required
                        hint="Your own time. Up to 30 days ahead." />
                    )}
                  </fieldset>
                  {tapReady && (
                    <div><button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={() => setMore(false)}>Done</button></div>
                  )}
                </div>
              )}
            </Step>
          </fieldset>
        </div>

        <aside className="es-anc-side" aria-label="Preview and send">
          <PhonePreview title={f.title} body={f.body} />

          <div className="es-card es-anc-summary">
            <dl className="es-anc-summary__list">
              <div><dt>To</dt><dd className="fx-break">{audienceName}</dd></div>
              <div><dt>Reaches</dt><dd>{reachText}</dd></div>
              <div><dt>Type</dt><dd><span className={`es-appnote-kind es-appnote-kind--${kind}`}>{kind === 'offer' ? 'News & offers' : 'Event update'}</span></dd></div>
              <div><dt>On tap</dt><dd className="fx-break">{tapText.replace(/^Opens (.)/, (_, c) => c.toUpperCase())}</dd></div>
              <div><dt>Sends</dt><dd>{whenText}</dd></div>
            </dl>

            {limitReached && f.when === 'now' && (
              <Notice tone="warning" title="Today’s limit is reached.">
                <p>{`You can send ${limit.perDay} in any 24 hours. Schedule this one under Delivery.`}</p>
              </Notice>
            )}

            <div className="fx-stack fx-stack--sm">
              <button type="submit" className="es-btn es-btn--primary es-btn--lg es-anc-send" disabled={!ready || busy}>
                <NavIcon name="send" size={18} />
                {busy ? 'Sending…' : f.when === 'later' ? 'Schedule notification' : gets ? `Send to ${gets.toLocaleString()} ${gets === 1 ? 'person' : 'people'}` : 'Send notification'}
              </button>
              <button type="button" className="es-btn es-btn--secondary es-anc-send" onClick={sendTest} disabled={!wordsReady || !tapReady || testing}>
                <NavIcon name="phone" size={18} />
                {testing ? 'Sending test…' : 'Send me a test'}
              </button>
              <p className="es-anc-note text-center">The test goes to your own phone, signed in to the Eventsli app.</p>
            </div>

            {limit && (
              <div className="es-anc-quota" aria-label={`${left} of ${limit.perDay} left in any 24 hours`}>
                <span className="es-anc-quota__dots" aria-hidden="true">
                  {Array.from({ length: limit.perDay }, (_, i) => <span key={i} className={i < limit.used ? 'is-used' : ''} />)}
                </span>
                <span>{`${left} of ${limit.perDay} left today`}{limit.upcoming ? ` · ${limit.upcoming} scheduled` : ''}</span>
              </div>
            )}
          </div>
        </aside>
      </form>

      <Panel icon="list" title="Sent and scheduled" description="Every notification with who got it and how many opened it.">
        {history.error ? <ErrorNotice error={history.error} onRetry={history.reload} />
          : !history.data ? <Loading variant="list" rows={3} label="Loading notifications" />
            : <HistoryList items={history.data.items} onCancel={cancel} />}
      </Panel>
    </div>
  );
}
