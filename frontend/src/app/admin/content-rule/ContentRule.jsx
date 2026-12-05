'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { post, del } from '../../utils/apiClient';
import { describeError, messageFor } from '../../utils/errors';
import { formatEventTime } from '../../lib/eventTime';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../components/ui/Toast';
import { useConfirm } from '../../components/ui/Confirm';
import { PageHeader } from '../../components/ui/Page';
import { Segmented } from '../../components/ui/Filters';
import { Loading, ErrorNotice } from '../../components/Feedback';
import { StackedEmpty } from '../../components/ui/SplitEmpty';
import { CalendarXArt } from '../../components/ui/Illustrations';
import FormError from '../../components/forms/FormError';
import SubmitButton from '../../components/forms/SubmitButton';
import NavIcon from '../../components/shell/NavIcon';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Admin › Content rule (owner decision, 2026-12-04).
 *
 * Events and venues built around alcohol, gambling, adult content or drugs are
 * not allowed on Eventsli at all (/guidelines). Most of the enforcement is
 * automatic and happens at publish (backend/services/contentReview.js): a
 * finding holds the event in the approval queue. This page is the rest:
 *
 *   REPORTED EVENTS  the moderation queue, one CASE per event (five reports of
 *            the same party are one decision). Status tabs: Needs review,
 *            Upheld, Dismissed, All, each with its count. Every case shows its
 *            reports and, on demand, its history from admin_audit (reports
 *            received, decisions with admin and note, take-downs).
 *
 *            "Take down" / "Suspend" call the event's own admin endpoint (the
 *            organizer is emailed your reason, open checkouts close), THEN close
 *            every open report on it as upheld with how it was acted on.
 *            "Dismiss" closes them with a required note; the event is untouched.
 *            A report never changes an event by itself.
 *
 *   VENUES   bars, pubs, clubs and casinos. An event at one is held for review
 *            when it is published.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const TABS = [
  { value: 'reports', label: 'Reported events' },
  { value: 'venues', label: 'Restricted venues' },
];

/**
 * A case's status, in words an admin reads at a glance. The tone matches what
 * the status means for the event: waiting, acted on, or left as it is.
 */
const CASE_STATUS = {
  open: { label: 'Needs review', tone: 'warning' },
  upheld: { label: 'Upheld', tone: 'danger' },
  dismissed: { label: 'Dismissed · no action', tone: 'muted' },
};
const ACTION_LABEL = {
  rejected: 'event taken down',
  suspended: 'event suspended',
  already_down: 'event was already off sale',
};
const QUEUE_TABS = ['open', 'upheld', 'dismissed', 'all'];
const QUEUE_LABEL = { open: 'Needs review', upheld: 'Upheld', dismissed: 'Dismissed', all: 'All' };

const REASON_LABEL = {
  alcohol: 'Alcohol', gambling: 'Gambling', adult: 'Adult content', drugs: 'Drugs', other: 'Something else',
};

/** One line per audit action on the event's trail. */
const HISTORY_LABEL = {
  'content.report_filed': 'Report received',
  'content.case_upheld': 'Reports upheld',
  'content.case_dismissed': 'Reports dismissed',
  'event.approved': 'Event approved',
  'event.rejected': 'Event taken down (rejected)',
  'event.suspended': 'Event suspended',
  'event.unsuspended': 'Suspension lifted',
  'event.cancelled': 'Event cancelled',
  'event.edited': 'Event edited by an admin',
};

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');

export default function ContentRule() {
  const [tab, setTab] = useState('reports');
  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Events"
        title="Content rule"
        lede="No events built around alcohol, gambling, adult content or drugs. New events are checked automatically when they are published; this is where reported events are decided and the venue list is kept."
      />
      <p className="text-sm text-muted">
        The public wording is the <Link href="/guidelines" className="text-accent underline">content guidelines</Link>.
        Events the automatic check held are in the <Link href="/admin" className="text-accent underline">approval queue</Link>.
        A report never changes an event by itself: only the actions below do, and each is recorded.
      </p>
      <Segmented label="Show" value={tab} onChange={setTab} options={TABS} />
      {tab === 'reports' ? <Queue /> : <Venues />}
    </div>
  );
}

// ─── The moderation queue ──────────────────────────────────────────────────

function Queue() {
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState('open');
  const { data, error, loading, reload } = useApi(`/admin/content/queue?status=${status}`, { raw: true });
  const [busyId, setBusyId] = useState(null);
  const cases = Array.isArray(data?.data) ? data.data : [];
  const counts = data?.meta?.counts || {};

  async function run(item, work, done) {
    setBusyId(item.eventId);
    try {
      await work();
      toast.success(done);
      reload();
    } catch (err) {
      toast.error(messageFor(err), { title: describeError(err).title });
      // The event may have changed under us (someone else decided it): show now.
      reload();
    } finally {
      setBusyId(null);
    }
  }

  /** Take the event down (reject) or suspend it, THEN close its reports as upheld. */
  async function act(item, how) {
    const suspend = how === 'suspended';
    const answer = await confirm({
      title: `${suspend ? 'Suspend' : 'Take down'} “${item.event?.title}”?`,
      body: (
        <>
          <p>{suspend
            ? 'The event is hidden and ticket sales stop until an admin lifts the suspension. Open checkouts close.'
            : 'The event is rejected: it leaves Eventsli, ticket sales stop and open checkouts close.'} The organizer is emailed your reason.</p>
          <p>All {item.openCount} open report{item.openCount === 1 ? '' : 's'} on it are closed as upheld. Both steps are kept in the event’s history.</p>
        </>
      ),
      reason: { label: 'Reason for the organizer', minLength: 10, maxLength: 2000, hint: 'Emailed to the organizer and kept in the audit trail.' },
      confirmLabel: suspend ? 'Suspend event' : 'Take down event',
      tone: 'danger',
    });
    if (!answer) return;
    run(item, async () => {
      await post(`/admin/events/${item.eventId}/${suspend ? 'suspend' : 'reject'}`, { reason: answer.reason }, { noRedirect: true });
      await post(`/admin/content/events/${item.eventId}/decide`, { decision: 'upheld', action: how, note: answer.reason }, { noRedirect: true });
    }, suspend ? 'Suspended. The organizer has been emailed.' : 'Taken down. The organizer has been emailed.');
  }

  /** The event is already off sale: record the reports as upheld without touching it. */
  async function upholdOnly(item) {
    const answer = await confirm({
      title: 'Close these reports as upheld?',
      body: <p>“{item.event?.title}” is {item.event?.status?.replace('_', ' ')}, so there is nothing to take down. The reports are closed as upheld.</p>,
      reason: { label: 'Note (optional)', minLength: 0, maxLength: 500, hint: 'Kept in the audit trail.' },
      confirmLabel: 'Close as upheld',
    });
    if (!answer) return;
    run(item, () => post(`/admin/content/events/${item.eventId}/decide`, {
      decision: 'upheld', action: 'already_down', note: answer.reason || null,
    }, { noRedirect: true }), 'Reports closed as upheld.');
  }

  async function dismiss(item) {
    const answer = await confirm({
      title: 'Dismiss these reports?',
      body: <p>The event stays exactly as it is. All {item.openCount} open report{item.openCount === 1 ? '' : 's'} on it are closed. A new report would open it again.</p>,
      reason: { label: 'Why it is fine', minLength: 10, maxLength: 500, hint: 'Kept in the audit trail, so the next admin knows why.' },
      confirmLabel: 'Dismiss',
    });
    if (!answer) return;
    run(item, () => post(`/admin/content/events/${item.eventId}/decide`, {
      decision: 'dismissed', note: answer.reason,
    }, { noRedirect: true }), 'Reports dismissed. The event is unchanged.');
  }

  return (
    <div className="fx-stack fx-stack--sm">
      <Segmented
        label="Status"
        value={status}
        onChange={setStatus}
        options={QUEUE_TABS.map((s) => ({ value: s, label: QUEUE_LABEL[s], count: counts[s] }))}
      />
      {error ? (
        <ErrorNotice error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading variant="list" rows={3} label="Loading reported events" />
      ) : cases.length === 0 ? (
        <StackedEmpty
          art={<CalendarXArt />}
          title={status === 'open' ? 'Nothing needs review.' : 'Nothing here.'}
          action={status === 'open' && <p className="es-caughtup"><NavIcon name="check" size={20} />You&rsquo;re all caught up</p>}
        >
          {status === 'open' ? 'When someone reports an event from its page, it appears here.' : 'No reported events in this state.'}
        </StackedEmpty>
      ) : (
        <ul className="fx-stack fx-stack--sm">
          {cases.map((c) => (
            <CaseCard
              key={c.eventId}
              item={c}
              busy={busyId === c.eventId}
              onAct={act}
              onUphold={upholdOnly}
              onDismiss={dismiss}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function CaseCard({ item, busy, onAct, onUphold, onDismiss }) {
  const [showHistory, setShowHistory] = useState(false);
  const s = CASE_STATUS[item.status] || { label: item.status, tone: 'neutral' };
  const live = item.event?.status === 'published';
  const decision = item.lastDecision;
  return (
    <li className="es-card fx-stack fx-stack--sm p-5">
      <div className="fx-row fx-row--between items-start">
        <div className="fx-min0 flex-1">
          <p className="fx-break text-lg font-medium text-ink">
            {item.event ? <Link href={`/admin/events/${item.eventId}`} className="hover:text-accent">{item.event.title}</Link> : 'Deleted event'}
          </p>
          <p className="text-sm text-muted">
            {item.event?.organizer?.name || 'Organizer'}
            {item.event?.venue && ` · ${item.event.venue}`}
            {item.event?.startsAt && ` · ${formatEventTime(item.event.startsAt, item.event.timezone)}`}
          </p>
        </div>
        <span className="es-status" data-tone={s.tone}>
          {s.label}{item.status === 'upheld' && ACTION_LABEL[decision?.action] ? ` · ${ACTION_LABEL[decision.action]}` : ''}
        </span>
      </div>

      <div className="fx-row gap-1">
        {Object.entries(item.reasons).map(([reason, n]) => (
          <span key={reason} className="es-pill">{REASON_LABEL[reason] || reason}{n > 1 ? ` ×${n}` : ''}</span>
        ))}
        <span className="es-pill">Event is {item.event?.status?.replace('_', ' ') || 'gone'}</span>
      </div>

      {/* Who is reporting, without naming anyone: a real problem is usually
          several unrelated people; a campaign is one burst, or rival organizers. */}
      {item.signals && (
        <div className="fx-row gap-1" aria-label="Report signals">
          <span className="es-pill">
            {item.signals.people} {item.signals.people === 1 ? 'person' : 'people'} · {item.signals.signedIn} signed in
          </span>
          {item.signals.organizers > 0 && (
            <span className="es-pill es-pill--warning">
              {item.signals.organizers} from organizer account{item.signals.organizers === 1 ? '' : 's'} — check for a rival
            </span>
          )}
          {item.signals.burst && <span className="es-pill es-pill--warning">Burst: many reports within an hour</span>}
          {item.signals.ownOrganizer && <span className="es-pill">Includes the event’s own organizer</span>}
        </div>
      )}

      <p className="text-xs text-subtle">
        {item.openCount > 0
          ? `${item.openCount} open report${item.openCount === 1 ? '' : 's'}`
          : `${item.totalCount} report${item.totalCount === 1 ? '' : 's'}`}
        {item.totalCount > item.openCount && item.openCount > 0 && ` · ${item.totalCount - item.openCount} decided earlier`}
        {` · first ${when(item.firstReportedAt)}`}
        {item.lastReportedAt !== item.firstReportedAt && ` · latest ${when(item.lastReportedAt)}`}
      </p>

      {decision && (
        <p className="fx-break text-sm text-muted">
          <span className="text-ink">Last decision:</span>{' '}
          {CASE_STATUS[decision.status]?.label || decision.status}
          {ACTION_LABEL[decision.action] && ` (${ACTION_LABEL[decision.action]})`}
          {decision.by && ` by ${decision.by.name}`}
          {decision.at && `, ${when(decision.at)}`}
          {decision.note && ` — “${decision.note}”`}
        </p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-ink">Reports ({item.totalCount})</summary>
        <ul className="fx-stack fx-stack--sm mt-2">
          {item.reports.map((r) => (
            <li key={r.id} className="rounded-(--es-radius-md) bg-bg-sunken px-4 py-3">
              <p className="text-ink">
                {REASON_LABEL[r.reason] || r.reason}
                <span className="text-subtle"> · {when(r.createdAt)} · {r.fromOrganizer ? 'organizer account' : r.fromAccount ? 'signed-in reporter' : 'anonymous'} · {r.status === 'open' ? 'open' : CASE_STATUS[r.status]?.label}</span>
              </p>
              {r.details && <p className="fx-break whitespace-pre-line text-muted">{r.details}</p>}
            </li>
          ))}
        </ul>
      </details>

      <details className="text-sm" onToggle={(e) => setShowHistory(e.currentTarget.open)}>
        <summary className="cursor-pointer text-ink">History</summary>
        {showHistory && <History eventId={item.eventId} />}
      </details>

      {item.status === 'open' && item.event && (
        <div className="fx-row">
          {live ? (
            <>
              <button type="button" className="es-btn es-btn--danger es-btn--sm" disabled={busy} onClick={() => onAct(item, 'rejected')}>
                Take down
              </button>
              <button type="button" className="es-btn es-btn--secondary es-btn--sm" disabled={busy} onClick={() => onAct(item, 'suspended')}>
                Suspend
              </button>
            </>
          ) : (
            <button type="button" className="es-btn es-btn--secondary es-btn--sm" disabled={busy} onClick={() => onUphold(item)}>
              Close as upheld
            </button>
          )}
          <button type="button" className="es-btn es-btn--secondary es-btn--sm" disabled={busy} onClick={() => onDismiss(item)}>
            Dismiss
          </button>
          {item.event.slug && (
            <Link href={`/e/${item.event.slug}`} target="_blank" rel="noreferrer" className="es-btn es-btn--ghost es-btn--sm">
              Public page<span className="sr-only"> (opens in a new tab)</span>
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

/** The event's moderation trail from the audit log, newest first. */
function History({ eventId }) {
  const { data, error, loading, reload } = useApi(`/admin/content/events/${eventId}/history`);
  const rows = Array.isArray(data) ? data : [];
  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (loading && !data) return <Loading variant="list" rows={2} label="Loading history" />;
  if (rows.length === 0) return <p className="mt-2 text-muted">Nothing recorded yet.</p>;
  return (
    <ol className="mt-2 fx-stack fx-stack--sm border-l border-border-base pl-4">
      {rows.map((h) => (
        <li key={h.id}>
          <p className="text-ink">
            {HISTORY_LABEL[h.action] || h.action}
            {h.detail && ACTION_LABEL[h.detail] && ` · ${ACTION_LABEL[h.detail]}`}
            {h.detail && REASON_LABEL[h.detail] && ` · ${REASON_LABEL[h.detail]}`}
            {h.reports ? ` · ${h.reports} report${h.reports === 1 ? '' : 's'}` : ''}
          </p>
          <p className="text-xs text-subtle">
            {when(h.at)}{h.by ? ` · ${h.by.name}` : h.action === 'content.report_filed' ? ' · from the public page' : ''}
          </p>
          {h.note && <p className="fx-break text-muted">“{h.note}”</p>}
        </li>
      ))}
    </ol>
  );
}

// ─── Restricted venues ─────────────────────────────────────────────────────

function Venues() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, loading, reload } = useApi('/admin/content/venues');
  const venues = Array.isArray(data) ? data : [];
  const nameId = useId();
  const cityId = useId();
  const reasonId = useId();
  const [form, setForm] = useState({ name: '', city: '', reason: 'alcohol' });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  async function add(e) {
    e.preventDefault();
    if (!form.name.trim() || busy) return;
    setBusy(true);
    setFormError(null);
    try {
      await post('/admin/content/venues', {
        name: form.name.trim(), city: form.city.trim() || null, reason: form.reason,
      }, { noRedirect: true });
      toast.success(`“${form.name.trim()}” is on the list. New events there are held for review.`);
      setForm({ name: '', city: '', reason: form.reason });
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove(venue) {
    const ok = await confirm({
      title: `Take “${venue.name}” off the list?`,
      body: <p>New events there will no longer be held for review because of the venue.</p>,
      confirmLabel: 'Remove',
    });
    if (!ok) return;
    try {
      await del(`/admin/content/venues/${venue.id}`, { noRedirect: true });
      toast.success('Removed from the list.');
      reload();
    } catch (err) {
      toast.error(messageFor(err), { title: describeError(err).title });
    }
  }

  return (
    <div className="fx-stack fx-stack--sm">
      <form onSubmit={add} className="es-card fx-stack fx-stack--sm p-5">
        <h2 className="text-base text-ink">Add a venue</h2>
        <p className="text-sm text-muted">Bars, pubs, clubs and casinos. Names are matched loosely (capitals, accents and punctuation ignored). Leave the city empty to match the name everywhere.</p>
        <div className="fx-grid fx-grid--3">
          <div className="fx-stack gap-1.5">
            <label htmlFor={nameId} className="text-sm text-ink">Venue name</label>
            <input id={nameId} className="es-input" value={form.name} maxLength={200} required
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="fx-stack gap-1.5">
            <label htmlFor={cityId} className="text-sm text-ink">City <span className="text-subtle">(optional)</span></label>
            <input id={cityId} className="es-input" value={form.city} maxLength={120}
              onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </div>
          <div className="fx-stack gap-1.5">
            <label htmlFor={reasonId} className="text-sm text-ink">Why</label>
            <select id={reasonId} className="es-input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>
              {Object.entries(REASON_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        <FormError error={formError} />
        <div><SubmitButton busy={busy} busyLabel="Adding…" disabled={!form.name.trim()}>Add to list</SubmitButton></div>
      </form>

      {error ? (
        <ErrorNotice error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading variant="list" rows={3} label="Loading venues" />
      ) : venues.length === 0 ? (
        <p className="text-sm text-muted">No venues on the list yet.</p>
      ) : (
        <ul className="es-card divide-y divide-border-base">
          {venues.map((v) => (
            <li key={v.id} className="fx-row fx-row--between items-center px-5 py-3">
              <div className="fx-min0 flex-1">
                <p className="fx-break text-ink">{v.name}</p>
                <p className="text-sm text-muted">{v.city || 'Any city'} · {REASON_LABEL[v.reason] || v.reason}</p>
              </div>
              <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={() => remove(v)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
